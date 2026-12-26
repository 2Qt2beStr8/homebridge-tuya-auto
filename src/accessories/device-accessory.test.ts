import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import type { API, PlatformAccessory } from 'homebridge';
import { classify } from '../engine/classify.js';
import type { Log, TuyaApi } from '../tuya/api.js';
import type { DeviceStatus, SchemaEntry, TuyaDevice } from '../tuya/types.js';
import { readShutdown } from '../valve-shutdown.js';
import { DeviceAccessory } from './device-accessory.js';
import { ExtraAccessory } from './extra-accessory.js';
import { classifyExtra } from '../engine/extra.js';

/**
 * A small stand-in for the parts of Homebridge that DeviceAccessory uses.
 * These tests describe what the accessory does today, so that it can be restructured without changing its behaviour.
 */
const CONSTANTS: Record<string, number> = {
  ACTIVE: 1,
  INACTIVE: 0,
  IN_USE: 1,
  NOT_IN_USE: 0,
  IRRIGATION: 1,
  CONFIGURED: 1,
  CONTACT_DETECTED: 0,
  CONTACT_NOT_DETECTED: 1,
  LEAK_NOT_DETECTED: 0,
  LEAK_DETECTED: 1,
  SMOKE_NOT_DETECTED: 0,
  SMOKE_DETECTED: 1,
  DECREASING: 0,
  INCREASING: 1,
  STOPPED: 2,
  NOT_CHARGEABLE: 2,
  BATTERY_LEVEL_NORMAL: 0,
  BATTERY_LEVEL_LOW: 1,
};

class FakeCharacteristic {
  value: unknown;
  getter: (() => unknown) | undefined;
  setter: ((value: unknown) => unknown) | undefined;
  props: Record<string, unknown> = {};
  readonly UUID: string;

  constructor(readonly label: string, uuid?: string, props?: Record<string, unknown>) {
    this.UUID = uuid ?? label;
    if (props) {
      this.props = props;
    }
  }

  onGet(handler: () => unknown): this {
    this.getter = handler;
    return this;
  }

  onSet(handler: (value: unknown) => unknown): this {
    this.setter = handler;
    return this;
  }

  setProps(props: Record<string, unknown>): this {
    this.props = { ...this.props, ...props };
    return this;
  }

  updateValue(value: unknown): this {
    this.value = value;
    return this;
  }

  get(): unknown {
    return this.getter ? this.getter() : this.value;
  }

  async set(value: unknown): Promise<void> {
    this.value = value;
    await this.setter?.(value);
  }
}

const characteristicTokens = new Map<string, Record<string, unknown>>();
const Characteristic = new Proxy(FakeCharacteristic, {
  get(target, property, receiver): unknown {
    if (typeof property === 'string' && /^[A-Z]/.test(property)) {
      let token = characteristicTokens.get(property);
      if (!token) {
        token = { UUID: property, ...CONSTANTS };
        characteristicTokens.set(property, token);
      }
      return token;
    }
    return Reflect.get(target, property, receiver) as unknown;
  },
});

const serviceTokens = new Map<string, { UUID: string }>();
const ServiceTypes: Record<string, { UUID: string }> = new Proxy<Record<string, { UUID: string }>>({}, {
  get(_target, property): { UUID: string } | undefined {
    if (typeof property !== 'string') {
      return undefined;
    }
    let token = serviceTokens.get(property);
    if (!token) {
      token = { UUID: property };
      serviceTokens.set(property, token);
    }
    return token;
  },
});

class FakeService {
  readonly characteristics: FakeCharacteristic[] = [];

  constructor(readonly UUID: string, public displayName: string, readonly subtype?: string) {}

  getCharacteristic(type: { UUID: string }): FakeCharacteristic {
    let found = this.characteristics.find(c => c.UUID === type.UUID);
    if (!found) {
      found = new FakeCharacteristic(type.UUID);
      this.characteristics.push(found);
    }
    return found;
  }

  setCharacteristic(type: { UUID: string }, value: unknown): this {
    this.getCharacteristic(type).value = value;
    return this;
  }

  updateCharacteristic(type: { UUID: string }, value: unknown): this {
    this.getCharacteristic(type).value = value;
    return this;
  }

  addCharacteristic(characteristic: FakeCharacteristic): FakeCharacteristic {
    this.characteristics.push(characteristic);
    return characteristic;
  }

  addOptionalCharacteristic(): void {}

  char(name: string): FakeCharacteristic {
    return this.getCharacteristic({ UUID: name });
  }
}

class FakeAccessory {
  readonly services: FakeService[] = [];
  readonly context: Record<string, unknown> = {};
  displayName = 'Device';

  getService(type: { UUID: string }): FakeService | undefined {
    return this.services.find(s => s.UUID === type.UUID);
  }

  getServiceById(type: { UUID: string }, subtype: string): FakeService | undefined {
    return this.services.find(s => s.UUID === type.UUID && s.subtype === subtype);
  }

  addService(type: { UUID: string }, name?: string, subtype?: string): FakeService {
    const service = new FakeService(type.UUID, name ?? type.UUID, subtype);
    this.services.push(service);
    return service;
  }

  removeService(service: FakeService): void {
    this.services.splice(this.services.indexOf(service), 1);
  }

  service(type: string, subtype?: string): FakeService {
    const found = this.services.find(s => s.UUID === type && s.subtype === subtype);
    if (!found) {
      throw new Error(`service ${type} ${subtype ?? ''} does not exist`);
    }
    return found;
  }
}

interface Post {
  path: string;
  body: unknown;
}

class FakeCloud {
  posts: Post[] = [];
  gets: string[] = [];
  /** What the Tuya Cloud answers when the status is read. */
  status: DeviceStatus[] = [];
  failPost = false;

  post(path: string, body: unknown): Promise<unknown> {
    this.posts.push({ path, body });
    return Promise.resolve(this.failPost ? { success: false, code: 2008, msg: 'device is offline' } : { success: true, result: true });
  }

  get(path: string): Promise<unknown> {
    this.gets.push(path);
    return Promise.resolve({ success: true, result: this.status });
  }

  /** The values that were sent, for example [['switch', true]]. */
  sent(): [string, unknown][] {
    return this.posts.flatMap(post => {
      const commands = (post.body as { commands?: { code: string; value: unknown }[] }).commands ?? [];
      return commands.map((command): [string, unknown] => [command.code, command.value]);
    });
  }
}

function entry(code: string, type: SchemaEntry['type'], property: Record<string, unknown> = {}, mode: SchemaEntry['mode'] = 'rw'): SchemaEntry {
  return { code, type, mode, property };
}

interface Options {
  schema: SchemaEntry[];
  status: DeviceStatus[];
  online?: boolean;
  valve?: boolean;
  category?: string;
  context?: Record<string, unknown>;
  /** Called before the accessory is built, to leave services in the cache as an earlier version would have. */
  cached?: (accessory: FakeAccessory) => void;
}

function build(options: Options) {
  const logs: string[] = [];
  const write = (text: string, ...args: unknown[]): void => {
    logs.push(args.reduce<string>((line, arg) => line.replace(/%[sd]/, String(arg)), text));
  };
  const log = { info: write, warn: write, error: write, debug: write } as unknown as Log;
  const accessory = new FakeAccessory();
  Object.assign(accessory.context, options.context ?? {});
  options.cached?.(accessory);
  const saves: number[] = [];
  const api = {
    hap: { Service: ServiceTypes, Characteristic, Formats: { FLOAT: 'float' }, Perms: { PAIRED_READ: 'pr', NOTIFY: 'ev' } },
    updatePlatformAccessories: () => {
      saves.push(Date.now());
    },
  } as unknown as API;
  const cloud = new FakeCloud();
  cloud.status = options.status;
  const device: TuyaDevice = {
    id: 'dev1',
    name: 'Test device',
    category: options.category ?? 'kg',
    online: options.online ?? true,
    productId: 'p',
    productName: 'Product',
    ownerId: 'o',
    schema: options.schema,
    status: options.status,
  };
  const accessoryUnderTest = new DeviceAccessory(api, cloud as unknown as TuyaApi, log, accessory as unknown as PlatformAccessory, device, classify(device), options.valve ?? false);
  return { accessory, cloud, logs, saves, subject: accessoryUnderTest };
}

/** Lets pending promises finish, then moves the clock. */
async function advance(ms: number): Promise<void> {
  for (let i = 0; i < 30; i += 1) {
    await Promise.resolve();
  }
  if (ms > 0) {
    mock.timers.tick(ms);
  }
  for (let i = 0; i < 30; i += 1) {
    await Promise.resolve();
  }
}

function withClock(run: () => Promise<void>): () => Promise<void> {
  return async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    try {
      await run();
    } finally {
      mock.timers.reset();
    }
  };
}

const SWITCH = [entry('switch_1', 'Boolean')];
const VALVE_SCHEMA = [entry('switch', 'Boolean')];
const ACTIVE = 1;
const INACTIVE = 0;

void test('a switch is shown as a Switch service and a command from the Home app is sent to the cloud', async () => {
  const h = build({ schema: SWITCH, status: [{ code: 'switch_1', value: false }] });
  const on = h.accessory.service('Switch', 'switch_1').char('On');
  assert.equal(on.get(), false);
  await on.set(true);
  assert.deepEqual(h.cloud.sent(), [['switch_1', true]]);
  assert.equal(h.cloud.posts[0]?.path, '/v1.0/devices/dev1/commands');
  assert.equal(on.get(), true);
});

void test('a switch command goes through the local connection first and sends nothing to the cloud when the device confirms', async () => {
  const h = build({ schema: SWITCH, status: [{ code: 'switch_1', value: false }] });
  const local: [string, unknown][] = [];
  h.subject.localCommand = (code, value) => {
    local.push([code, value]);
    return Promise.resolve(true);
  };
  await h.accessory.service('Switch', 'switch_1').char('On').set(true);
  assert.deepEqual(local, [['switch_1', true]]);
  assert.deepEqual(h.cloud.posts, []);
  assert.ok(h.logs.some(line => line.includes('turned on (HomeKit, local)')));
});

void test('a switch command goes to the cloud when the local connection does not confirm', async () => {
  const h = build({ schema: SWITCH, status: [{ code: 'switch_1', value: false }] });
  h.subject.localCommand = () => Promise.resolve(false);
  await h.accessory.service('Switch', 'switch_1').char('On').set(true);
  assert.deepEqual(h.cloud.sent(), [['switch_1', true]]);
});

void test('reading a switch fails while the device is offline, and a command is refused', async () => {
  const h = build({ schema: SWITCH, status: [{ code: 'switch_1', value: true }], online: false });
  const on = h.accessory.service('Switch', 'switch_1').char('On');
  assert.throws(() => on.get());
  await assert.rejects(on.set(false));
  assert.deepEqual(h.cloud.posts, []);
});

void test('a failing cloud command is reported to the Home app and does not change the shown state', async () => {
  const h = build({ schema: SWITCH, status: [{ code: 'switch_1', value: false }] });
  h.cloud.failPost = true;
  const on = h.accessory.service('Switch', 'switch_1').char('On');
  await assert.rejects(on.set(true));
  assert.equal(on.get(), false);
});

void test('a state update from Tuya reaches the characteristic', () => {
  const h = build({ schema: SWITCH, status: [{ code: 'switch_1', value: false }] });
  const on = h.accessory.service('Switch', 'switch_1').char('On');
  h.subject.update({ online: true, status: [{ code: 'switch_1', value: true }] });
  assert.equal(on.value, true);
  assert.equal(on.get(), true);
});

void test('an outlet with measurements is shown as an Outlet with Eve power values, in use when it draws power', () => {
  const h = build({
    category: 'cz',
    schema: [entry('switch_1', 'Boolean'), entry('cur_power', 'Integer', { scale: 0 }), entry('cur_voltage', 'Integer', { scale: 0 }), entry('cur_current', 'Integer', { scale: 0, unit: 'A' })],
    status: [{ code: 'switch_1', value: true }, { code: 'cur_power', value: 12 }, { code: 'cur_voltage', value: 230 }, { code: 'cur_current', value: 2 }],
  });
  const outlet = h.accessory.service('Outlet', 'switch_1');
  assert.equal(outlet.char('OutletInUse').get(), true);
  const eve = (uuid: string): unknown => outlet.characteristics.find(c => c.UUID === uuid)?.get();
  assert.equal(eve('E863F10D-079E-48FF-8F27-9C2605A29F52'), 12);
  assert.equal(eve('E863F10A-079E-48FF-8F27-9C2605A29F52'), 230);
  assert.equal(eve('E863F126-079E-48FF-8F27-9C2605A29F52'), 2);
  h.subject.update({ online: true, status: [{ code: 'switch_1', value: true }, { code: 'cur_power', value: 0 }] });
  assert.equal(outlet.char('OutletInUse').get(), false);
});

void test('services that no longer belong to the device are removed from the cache', () => {
  const h = build({
    schema: SWITCH,
    status: [{ code: 'switch_1', value: false }],
    cached: accessory => {
      accessory.addService(ServiceTypes['Valve'] as { UUID: string }, 'old', 'switch_1');
      accessory.addService(ServiceTypes['Fan'] as { UUID: string }, 'old fan');
    },
  });
  const kinds = h.accessory.services.map(s => s.UUID).sort();
  assert.deepEqual(kinds, ['AccessoryInformation', 'Switch']);
});

void test('a valve is shown with a ten minute default duration, and a stale Switch service is replaced', () => {
  const h = build({
    schema: VALVE_SCHEMA,
    status: [{ code: 'switch', value: false }],
    valve: true,
    cached: accessory => {
      accessory.addService(ServiceTypes['Switch'] as { UUID: string }, 'old', 'switch');
    },
  });
  const valve = h.accessory.service('Valve', 'switch');
  assert.equal(valve.char('SetDuration').get(), 600);
  assert.equal(valve.char('Active').get(), INACTIVE);
  assert.equal(valve.char('ValveType').value, 1);
  assert.equal(h.accessory.services.some(s => s.UUID === 'Switch'), false);
});

void test('turning a valve on sends the command, stores the end time and shows the remaining time', withClock(async () => {
  const h = build({ schema: VALVE_SCHEMA, status: [{ code: 'switch', value: false }], valve: true });
  const valve = h.accessory.service('Valve', 'switch');
  await valve.char('Active').set(ACTIVE);
  assert.deepEqual(h.cloud.sent(), [['switch', true]]);
  assert.equal(readShutdown(h.accessory.context, 'switch').endsAt, 1_000_000 + 600_000);
  assert.equal(valve.char('RemainingDuration').value, 600);
  assert.equal(valve.char('InUse').value, 1);
  assert.equal(valve.char('Active').get(), ACTIVE);
  assert.ok(h.logs.some(line => line.includes('valve opened for 600 seconds')));
}));

void test('a changed duration is stored and used for the next run', withClock(async () => {
  const h = build({ schema: VALVE_SCHEMA, status: [{ code: 'switch', value: false }], valve: true });
  const valve = h.accessory.service('Valve', 'switch');
  await valve.char('SetDuration').set(300);
  assert.equal(h.accessory.context['valveDuration:switch'], 300);
  await valve.char('Active').set(ACTIVE);
  assert.equal(readShutdown(h.accessory.context, 'switch').endsAt, 1_000_000 + 300_000);
}));

void test('the same valve command sent twice in a row is sent once', withClock(async () => {
  const h = build({ schema: VALVE_SCHEMA, status: [{ code: 'switch', value: false }], valve: true });
  const active = h.accessory.service('Valve', 'switch').char('Active');
  await active.set(ACTIVE);
  await active.set(ACTIVE);
  assert.deepEqual(h.cloud.sent(), [['switch', true]]);
}));

void test('when the timer ends, the valve is switched off and the order ends after the device confirmed off', withClock(async () => {
  const h = build({ schema: VALVE_SCHEMA, status: [{ code: 'switch', value: false }], valve: true });
  const valve = h.accessory.service('Valve', 'switch');
  await valve.char('SetDuration').set(60);
  await valve.char('Active').set(ACTIVE);
  h.cloud.status = [{ code: 'switch', value: false }];
  await advance(60_000);
  assert.deepEqual(h.cloud.sent(), [['switch', true], ['switch', false]]);
  assert.equal(readShutdown(h.accessory.context, 'switch').offPending, true);
  await advance(8_000);
  assert.equal(valve.char('Active').value, INACTIVE);
  assert.equal(valve.char('InUse').value, 0);
  assert.equal(valve.char('RemainingDuration').value, 0);
  assert.deepEqual(readShutdown(h.accessory.context, 'switch'), { endsAt: undefined, offPending: false });
}));

void test('if the device still reports on after the command, the order stays open and the command is sent again after 30 seconds', withClock(async () => {
  const h = build({ schema: VALVE_SCHEMA, status: [{ code: 'switch', value: false }], valve: true });
  const valve = h.accessory.service('Valve', 'switch');
  await valve.char('SetDuration').set(60);
  await valve.char('Active').set(ACTIVE);
  h.cloud.status = [{ code: 'switch', value: true }];
  await advance(60_000);
  await advance(8_000);
  assert.equal(readShutdown(h.accessory.context, 'switch').offPending, true);
  assert.equal(h.cloud.sent().filter(([, value]) => value === false).length, 1);
  await advance(30_000);
  assert.equal(h.cloud.sent().filter(([, value]) => value === false).length, 2);
  h.cloud.status = [{ code: 'switch', value: false }];
  await advance(8_000);
  assert.deepEqual(readShutdown(h.accessory.context, 'switch'), { endsAt: undefined, offPending: false });
}));

void test('a device that reports off while the shutdown order is open says so and the order stays open', withClock(async () => {
  const h = build({ schema: VALVE_SCHEMA, status: [{ code: 'switch', value: false }], valve: true });
  const valve = h.accessory.service('Valve', 'switch');
  await valve.char('SetDuration').set(60);
  await valve.char('Active').set(ACTIVE);
  h.cloud.status = [{ code: 'switch', value: true }];
  await advance(60_000);
  await advance(8_000);
  assert.equal(readShutdown(h.accessory.context, 'switch').offPending, true);
  h.subject.update({ online: true, status: [{ code: 'switch', value: false }] });
  assert.ok(h.logs.some(line => line.includes('the device reports off. The shutdown order stays open')));
  assert.equal(h.logs.some(line => line.includes('changed outside HomeKit')), false);
  assert.equal(readShutdown(h.accessory.context, 'switch').offPending, true);
}));

void test('a device that is turned off outside HomeKit ends the timer, says so and gets no further command', withClock(async () => {
  const h = build({ schema: VALVE_SCHEMA, status: [{ code: 'switch', value: false }], valve: true });
  const valve = h.accessory.service('Valve', 'switch');
  await valve.char('SetDuration').set(300);
  await valve.char('Active').set(ACTIVE);
  await advance(70_000);
  h.cloud.status = [{ code: 'switch', value: false }];
  h.subject.update({ online: true, status: [{ code: 'switch', value: false }] });
  await advance(0);
  assert.ok(h.logs.some(line => line.includes('the valve timer ends because the device was turned off outside HomeKit')));
  assert.deepEqual(readShutdown(h.accessory.context, 'switch'), { endsAt: undefined, offPending: false });
  await advance(300_000);
  assert.equal(h.logs.some(line => line.includes('the timer ended, turning off')), false);
  assert.deepEqual(h.cloud.sent(), [['switch', true]]);
}));

void test('turning the valve off while it is still being turned on switches it off afterwards', withClock(async () => {
  const h = build({ schema: VALVE_SCHEMA, status: [{ code: 'switch', value: false }], valve: true });
  const valve = h.accessory.service('Valve', 'switch');
  let finishOn: () => void = () => undefined;
  const slow = new Promise<void>(resolve => { finishOn = resolve; });
  const order: unknown[] = [];
  h.subject.localCommand = async (_code, value) => {
    if (value === true) {
      await slow;
    }
    order.push(value);
    return true;
  };
  const on = valve.char('Active').set(1);
  const off = valve.char('Active').set(0);
  finishOn();
  await on;
  await off;
  await advance(0);
  assert.deepEqual(order, [true, false]);
  assert.equal(h.subject.flag('switch'), false);
  assert.deepEqual(readShutdown(h.accessory.context, 'switch'), { endsAt: undefined, offPending: false });
}));

void test('turning the valve off in the Home app sends the command and waits for the confirmation', withClock(async () => {
  const h = build({ schema: VALVE_SCHEMA, status: [{ code: 'switch', value: true }], valve: true });
  const valve = h.accessory.service('Valve', 'switch');
  h.cloud.status = [{ code: 'switch', value: false }];
  await valve.char('Active').set(INACTIVE);
  assert.deepEqual(h.cloud.sent(), [['switch', false]]);
  assert.equal(readShutdown(h.accessory.context, 'switch').offPending, true);
  await advance(8_000);
  assert.deepEqual(readShutdown(h.accessory.context, 'switch'), { endsAt: undefined, offPending: false });
  assert.equal(valve.char('Active').value, INACTIVE);
}));

void test('after a restart, an overdue shutdown is carried out at once', withClock(async () => {
  const h = build({
    schema: VALVE_SCHEMA,
    status: [{ code: 'switch', value: true }],
    valve: true,
    context: { 'valveEnd:switch': 900_000 },
  });
  await advance(0);
  assert.deepEqual(h.cloud.sent(), [['switch', false]]);
}));

void test('after a restart without the Tuya Cloud, an overdue shutdown goes through the local connection', withClock(async () => {
  const h = build({
    schema: VALVE_SCHEMA,
    status: [{ code: 'switch', value: true }],
    valve: true,
    context: { 'valveEnd:switch': 900_000 },
  });
  const local: [string, unknown][] = [];
  // The platform sets this right after the accessory was created.
  h.subject.localCommand = (code, value) => {
    local.push([code, value]);
    return Promise.resolve(true);
  };
  await advance(0);
  assert.deepEqual(local, [['switch', false]]);
  assert.deepEqual(h.cloud.sent(), []);
}));

void test('after a restart, a stored end time in the future continues the timer and switches off when it is reached', withClock(async () => {
  const h = build({
    schema: VALVE_SCHEMA,
    status: [{ code: 'switch', value: true }],
    valve: true,
    context: { 'valveEnd:switch': 1_000_000 + 120_000 },
  });
  assert.ok(h.logs.some(line => line.includes('the valve timer continues with 120 seconds left')));
  assert.deepEqual(h.cloud.posts, []);
  await advance(119_000);
  assert.deepEqual(h.cloud.posts, []);
  await advance(1_000);
  assert.deepEqual(h.cloud.sent(), [['switch', false]]);
}));

void test('an offline device that was last reported off ends an overdue order without repeating it', withClock(async () => {
  const h = build({
    schema: VALVE_SCHEMA,
    status: [{ code: 'switch', value: false }],
    online: false,
    valve: true,
    context: { 'valveEnd:switch': 900_000 },
  });
  h.cloud.failPost = true;
  await advance(0);
  const attempts = h.cloud.posts.length;
  assert.equal(attempts, 1);
  assert.ok(h.logs.some(line => line.includes('the device is confirmed off')));
  assert.deepEqual(readShutdown(h.accessory.context, 'switch'), { endsAt: undefined, offPending: false });
  await advance(600_000);
  assert.equal(h.cloud.posts.length, attempts);
}));

void test('an offline device whose last state was on is tried again, because it may be running', withClock(async () => {
  const h = build({
    schema: VALVE_SCHEMA,
    status: [{ code: 'switch', value: true }],
    online: false,
    valve: true,
    context: { 'valveEnd:switch': 900_000 },
  });
  h.cloud.failPost = true;
  await advance(0);
  assert.equal(h.cloud.posts.length, 1);
  assert.equal(readShutdown(h.accessory.context, 'switch').offPending, true);
  await advance(30_000);
  assert.equal(h.cloud.posts.length, 2);
}));

void test('turning off in the Home app while the device is offline and was last reported off ends the order and reports no error', withClock(async () => {
  const h = build({ schema: VALVE_SCHEMA, status: [{ code: 'switch', value: false }], online: false, valve: true });
  const valve = h.accessory.service('Valve', 'switch');
  h.cloud.failPost = true;
  await valve.char('Active').set(INACTIVE);
  assert.ok(h.logs.some(line => line.includes('The order to turn off ends here')));
  assert.deepEqual(readShutdown(h.accessory.context, 'switch'), { endsAt: undefined, offPending: false });
  const attempts = h.cloud.posts.length;
  await advance(600_000);
  assert.equal(h.cloud.posts.length, attempts);
}));

void test('turning off in the Home app while the device is offline and was last reported on is refused and tried again', withClock(async () => {
  const h = build({ schema: VALVE_SCHEMA, status: [{ code: 'switch', value: true }], online: false, valve: true });
  const valve = h.accessory.service('Valve', 'switch');
  h.cloud.failPost = true;
  await assert.rejects(valve.char('Active').set(INACTIVE));
  assert.equal(readShutdown(h.accessory.context, 'switch').offPending, true);
  const attempts = h.cloud.posts.length;
  await advance(30_000);
  assert.equal(h.cloud.posts.length, attempts + 1);
}));

const LIGHT = [
  entry('switch_led', 'Boolean'),
  entry('bright_value_v2', 'Integer', { min: 10, max: 1000, scale: 0, step: 1 }),
  entry('temp_value_v2', 'Integer', { min: 0, max: 1000, scale: 0, step: 1 }),
  entry('colour_data_v2', 'Json'),
  entry('work_mode', 'Enum', { range: ['white', 'colour'] }),
];
const LIGHT_STATUS: DeviceStatus[] = [
  { code: 'switch_led', value: true },
  { code: 'bright_value_v2', value: 505 },
  { code: 'temp_value_v2', value: 500 },
  { code: 'colour_data_v2', value: '{"h":120,"s":500,"v":800}' },
  { code: 'work_mode', value: 'white' },
];

void test('a light shows brightness, colour temperature, hue and saturation from the Tuya values', () => {
  const h = build({ schema: LIGHT, status: LIGHT_STATUS, category: 'dj' });
  const light = h.accessory.service('Lightbulb');
  assert.equal(light.char('On').get(), true);
  assert.equal(light.char('Brightness').get(), 50);
  assert.equal(light.char('ColorTemperature').get(), 320);
  assert.equal(light.char('Hue').get(), 120);
  assert.equal(light.char('Saturation').get(), 50);
});

void test('a light sends the brightness and the colour temperature as Tuya values', async () => {
  const h = build({ schema: LIGHT, status: LIGHT_STATUS, category: 'dj' });
  const light = h.accessory.service('Lightbulb');
  await light.char('On').set(false);
  await light.char('Brightness').set(100);
  await light.char('ColorTemperature').set(140);
  assert.deepEqual(h.cloud.sent(), [['switch_led', false], ['bright_value_v2', 1000], ['temp_value_v2', 1000]]);
});

void test('a colour change is collected for a moment, sent as one value and switches the light to colour mode', withClock(async () => {
  const h = build({ schema: LIGHT, status: LIGHT_STATUS, category: 'dj' });
  const light = h.accessory.service('Lightbulb');
  await light.char('Hue').set(200);
  await light.char('Saturation').set(100);
  assert.deepEqual(h.cloud.posts, []);
  await advance(150);
  assert.deepEqual(h.cloud.sent(), [['colour_data_v2', '{"h":200,"s":1000,"v":800}'], ['work_mode', 'colour']]);
}));

void test('a cover with a position data point shows the position and moves to the wanted one', async () => {
  const h = build({
    schema: [entry('control', 'Enum', { range: ['open', 'stop', 'close'] }), entry('percent_control', 'Integer', { min: 0, max: 100, scale: 0, step: 1 }), entry('percent_state', 'Integer', { min: 0, max: 100, scale: 0, step: 1 }, 'ro')],
    status: [{ code: 'percent_state', value: 30 }, { code: 'percent_control', value: 30 }],
    category: 'cl',
  });
  const cover = h.accessory.service('WindowCovering');
  assert.equal(cover.char('CurrentPosition').get(), 70);
  assert.equal(cover.char('TargetPosition').get(), 70);
  assert.equal(cover.char('PositionState').get(), 2);
  await cover.char('TargetPosition').set(100);
  assert.deepEqual(h.cloud.sent(), [['percent_control', 0]]);
});

void test('a cover with only open and close commands is opened from 50 percent up and remembers the position', async () => {
  const h = build({
    schema: [entry('control', 'Enum', { range: ['open', 'stop', 'close'] })],
    status: [],
    category: 'cl',
  });
  const cover = h.accessory.service('WindowCovering');
  assert.equal(cover.char('CurrentPosition').get(), 100);
  await cover.char('TargetPosition').set(10);
  assert.deepEqual(h.cloud.sent(), [['control', 'close']]);
  assert.equal(cover.char('CurrentPosition').get(), 0);
});

void test('contact, motion and leak sensors report the alarm state', () => {
  const h = build({
    schema: [
      entry('doorcontact_state', 'Boolean', {}, 'ro'),
      entry('pir', 'Enum', { range: ['pir', 'none'] }, 'ro'),
      entry('watersensor_state', 'Enum', { range: ['normal', 'alarm'] }, 'ro'),
    ],
    status: [{ code: 'doorcontact_state', value: true }, { code: 'pir', value: 'none' }, { code: 'watersensor_state', value: 'alarm' }],
    category: 'mcs',
  });
  assert.equal(h.accessory.service('ContactSensor').char('ContactSensorState').get(), 1);
  assert.equal(h.accessory.service('MotionSensor').char('MotionDetected').get(), false);
  assert.equal(h.accessory.service('LeakSensor').char('LeakDetected').get(), 1);
  h.subject.update({ online: true, status: [{ code: 'pir', value: 'pir' }] });
  assert.equal(h.accessory.service('MotionSensor').char('MotionDetected').get(), true);
});

void test('a temperature and humidity sensor reports scaled values and a low battery', () => {
  const h = build({
    schema: [
      entry('temp_current', 'Integer', { min: -200, max: 600, scale: 1 }, 'ro'),
      entry('humidity_value', 'Integer', { min: 0, max: 100, scale: 0 }, 'ro'),
      entry('battery_state', 'Enum', { range: ['low', 'middle', 'high'] }, 'ro'),
    ],
    status: [{ code: 'temp_current', value: 215 }, { code: 'humidity_value', value: 48 }, { code: 'battery_state', value: 'low' }],
    category: 'wsdcg',
  });
  assert.equal(h.accessory.service('TemperatureSensor').char('CurrentTemperature').get(), 21.5);
  assert.equal(h.accessory.service('HumiditySensor').char('CurrentRelativeHumidity').get(), 48);
  assert.equal(h.accessory.service('Battery').char('StatusLowBattery').get(), 1);
});

void test('a sensor that counts in Fahrenheit is shown in Celsius', () => {
  const h = build({ schema: [entry('temp_current', 'Integer', { unit: '℉', min: -40, max: 2120, scale: 1 }, 'ro')], status: [{ code: 'temp_current', value: 720 }] });
  const temperature = h.accessory.service('TemperatureSensor').char('CurrentTemperature');
  assert.equal(temperature.get(), 22.2);
  assert.deepEqual([temperature.props['minValue'], temperature.props['maxValue']], [-20, 100]);
});

void test('a sensor that counts in Celsius stays as it is', () => {
  const h = build({ schema: [entry('temp_current', 'Integer', { unit: '℃', min: -200, max: 600, scale: 1 }, 'ro')], status: [{ code: 'temp_current', value: 215 }] });
  assert.equal(h.accessory.service('TemperatureSensor').char('CurrentTemperature').get(), 21.5);
});

void test('a thermostat that counts in Fahrenheit is read and set in Celsius', async () => {
  const h = build({ schema: SWITCH, status: [] });
  const accessory = new FakeAccessory();
  const cloud = new FakeCloud();
  const device: TuyaDevice = {
    id: 'dev2', name: 'Thermostat', category: 'wk', online: true, productId: 'p', productName: 'P', ownerId: 'o',
    schema: [entry('switch', 'Boolean'), entry('temp_set', 'Integer', { unit: '℉', min: 41, max: 95, scale: 0, step: 1 }), entry('temp_current', 'Integer', { unit: '℉', min: 0, max: 200, scale: 0 }, 'ro')],
    status: [{ code: 'switch', value: true }, { code: 'temp_set', value: 70 }, { code: 'temp_current', value: 68 }],
  };
  const plan = classifyExtra(device);
  assert.ok(plan);
  new ExtraAccessory(h.subject.api, cloud as unknown as TuyaApi, h.subject.log, accessory as unknown as PlatformAccessory, device, plan);
  const service = accessory.service('Thermostat');
  assert.equal(service.char('CurrentTemperature').get(), 20);
  assert.equal(service.char('TargetTemperature').get(), 21.1);
  assert.deepEqual([service.char('TargetTemperature').props['minValue'], service.char('TargetTemperature').props['maxValue']], [5, 35]);
  await service.char('TargetTemperature').set(22.2);
  assert.deepEqual(cloud.sent(), [['temp_set', 72]]);
});

void test('a local command from the Home app is not logged as a change from outside', async () => {
  const h = build({ schema: SWITCH, status: [{ code: 'switch_1', value: false }] });
  h.subject.localCommand = (code, value) => {
    h.subject.update({ online: true, status: [{ code, value }] });
    return Promise.resolve(true);
  };
  await h.accessory.service('Switch', 'switch_1').char('On').set(true);
  assert.equal(h.logs.some(line => line.includes('outside HomeKit')), false, h.logs.join(' | '));
  h.subject.update({ online: true, status: [{ code: 'switch_1', value: false }] });
  assert.equal(h.logs.some(line => line.includes('turned off (changed outside HomeKit)')), true);
});

void test('a cover without a position shows its new position at once', async () => {
  const h = build({ category: 'cl', schema: [entry('control', 'Enum', { range: ['open', 'stop', 'close'] })], status: [{ code: 'control', value: 'open' }] });
  const service = h.accessory.service('WindowCovering');
  await service.char('TargetPosition').set(0);
  assert.equal(service.char('CurrentPosition').value, 0);
});

void test('a valve of a removed device is not switched off any more', withClock(async () => {
  const h = build({ schema: VALVE_SCHEMA, status: [{ code: 'switch', value: false }], valve: true });
  await h.accessory.service('Valve', 'switch').char('Active').set(ACTIVE);
  h.cloud.failPost = true;
  await advance(600_000);
  const attempts = h.cloud.sent().length;
  assert.ok(attempts >= 2, 'the timer has ended and the plugin tries to turn off');
  h.subject.dispose();
  await advance(600_000);
  await advance(600_000);
  assert.equal(h.cloud.sent().length, attempts);
}));

void test('a garage door that does not arrive is not shown as moving for ever', withClock(async () => {
  const h = build({ schema: SWITCH, status: [] });
  const accessory = new FakeAccessory();
  const cloud = new FakeCloud();
  const device: TuyaDevice = {
    id: 'dev3', name: 'Garage', category: 'ckmkzq', online: true, productId: 'p', productName: 'P', ownerId: 'o',
    schema: [entry('switch_1', 'Boolean'), entry('doorcontact_state', 'Boolean', {}, 'ro')],
    status: [{ code: 'switch_1', value: false }, { code: 'doorcontact_state', value: false }],
  };
  const plan = classifyExtra(device);
  assert.ok(plan);
  const garage = new ExtraAccessory(h.subject.api, cloud as unknown as TuyaApi, h.subject.log, accessory as unknown as PlatformAccessory, device, plan);
  const state = accessory.service('GarageDoorOpener').char('CurrentDoorState');
  await accessory.service('GarageDoorOpener').char('TargetDoorState').set(0);
  garage.update({ online: true, status: [] });
  assert.equal(state.value, 2, 'opening');
  await advance(60_002);
  assert.equal(state.value, 1, 'closed, as the contact says');
}));

void test('a cover without a position follows the Tuya app and keeps its position after a stop and a restart', async () => {
  const schema = [entry('control', 'Enum', { range: ['open', 'stop', 'close'] })];
  const first = build({ category: 'cl', schema, status: [{ code: 'control', value: 'open' }] });
  const current = first.accessory.service('WindowCovering').char('CurrentPosition');
  first.subject.update({ online: true, status: [{ code: 'control', value: 'close' }] });
  assert.equal(current.value, 0, 'closed in the Tuya app');
  assert.equal(first.saves.length, 1);
  first.subject.update({ online: true, status: [{ code: 'control', value: 'stop' }] });
  assert.equal(current.value, 0);
  assert.equal(first.saves.length, 1);

  const second = build({ category: 'cl', schema, status: [{ code: 'control', value: 'stop' }], context: first.accessory.context });
  assert.equal(second.accessory.service('WindowCovering').char('CurrentPosition').get(), 0);
  await second.accessory.service('WindowCovering').char('TargetPosition').set(100);
  assert.equal(second.accessory.service('WindowCovering').char('CurrentPosition').value, 100);
  assert.equal(second.accessory.context['coverPosition'], 100);

  const third = build({ category: 'cl', schema, status: [{ code: 'control', value: 'close' }] });
  third.subject.update({ online: true, status: [{ code: 'control', value: 'stop' }] });
  assert.equal(third.accessory.service('WindowCovering').char('CurrentPosition').value, 0, 'known since the start');
});
