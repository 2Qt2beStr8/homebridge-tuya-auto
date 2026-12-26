import assert from 'node:assert/strict';
import test from 'node:test';
import { classify } from './engine/classify.js';
import { MatterBridge, MatterOutlet } from './matter.js';
import type { MatterApi } from './matter.js';
import type { Log, TuyaApi } from './tuya/api.js';
import type { TuyaDevice } from './tuya/types.js';

interface Handlers {
  handlers: { onOff: { on: () => Promise<void>; off: () => Promise<void> } };
}

function setup(online: boolean): { handlers: Handlers['handlers']['onOff']; outlet: MatterOutlet; posts: string[] } {
  const device: TuyaDevice = {
    id: 'device1',
    name: 'Test outlet',
    category: 'cz',
    online,
    productId: 'p',
    productName: 'Plug',
    ownerId: 'o',
    schema: [{ code: 'switch_1', mode: 'rw', type: 'Boolean', property: {} }],
    status: [{ code: 'switch_1', value: false }],
  };
  const posts: string[] = [];
  const cloud = {
    post: (path: string): Promise<{ success: true; result: boolean }> => {
      posts.push(path);
      return Promise.resolve({ success: true, result: true });
    },
  } as unknown as TuyaApi;
  const matter: MatterApi = {
    deviceTypes: { OnOffOutlet: {} },
    registerPlatformAccessories: () => Promise.resolve(),
    unregisterPlatformAccessories: () => Promise.resolve(),
    updateAccessoryState: () => Promise.resolve(),
  };
  const log = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as unknown as Log;
  const outlet = new MatterOutlet(matter, cloud, log, device, classify(device), seed => seed);
  const [first] = outlet.accessories() as Handlers[];
  if (!first) {
    throw new Error('no accessory');
  }
  return { handlers: first.handlers.onOff, outlet, posts };
}

void test('a confirmed local command does not use the cloud', async () => {
  const { handlers, outlet, posts } = setup(true);
  const sent: [string, unknown][] = [];
  outlet.localCommand = (code, value) => {
    sent.push([code, value]);
    return Promise.resolve(true);
  };
  await handlers.on();
  assert.deepEqual(sent, [['switch_1', true]]);
  assert.equal(posts.length, 0);
});

void test('an unconfirmed local command goes through the cloud', async () => {
  const { handlers, outlet, posts } = setup(true);
  outlet.localCommand = () => Promise.resolve(false);
  await handlers.on();
  assert.equal(posts.length, 1);
  assert.match(posts[0] ?? '', /\/commands$/);
});

void test('a failing local command goes through the cloud', async () => {
  const { handlers, outlet, posts } = setup(true);
  outlet.localCommand = () => Promise.reject(new Error('socket closed'));
  await handlers.off();
  assert.equal(posts.length, 1);
});

void test('without a local connection the cloud is used', async () => {
  const { handlers, posts } = setup(true);
  await handlers.on();
  assert.equal(posts.length, 1);
});

void test('an offline device can still be switched locally, but not through the cloud', async () => {
  const local = setup(false);
  local.outlet.localCommand = () => Promise.resolve(true);
  await local.handlers.on();
  assert.equal(local.posts.length, 0);

  const cloudOnly = setup(false);
  await assert.rejects(cloudOnly.handlers.on(), /offline/);
  assert.equal(cloudOnly.posts.length, 0);
});


void test('retries removing cached Matter accessories after unregister fails', async () => {
  let attempts = 0;
  const matter: MatterApi = {
    deviceTypes: { OnOffOutlet: {} },
    registerPlatformAccessories: () => Promise.resolve(),
    unregisterPlatformAccessories: () => {
      attempts += 1;
      return attempts === 1 ? Promise.reject(new Error('temporary Matter failure')) : Promise.resolve();
    },
    updateAccessoryState: () => Promise.resolve(),
  };
  const log = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as unknown as Log;
  const bridge = new MatterBridge(matter, true, seed => seed);
  bridge.remember('stale-accessory');

  await assert.rejects(bridge.sync([], new Set(), log), /temporary Matter failure/);
  await bridge.sync([], new Set(), log);

  assert.equal(attempts, 2);
});


void test('retries registering a Matter outlet after registration fails', async () => {
  let attempts = 0;
  const matter: MatterApi = {
    deviceTypes: { OnOffOutlet: {} },
    registerPlatformAccessories: () => {
      attempts += 1;
      return attempts === 1 ? Promise.reject(new Error('temporary Matter failure')) : Promise.resolve();
    },
    unregisterPlatformAccessories: () => Promise.resolve(),
    updateAccessoryState: () => Promise.resolve(),
  };
  const log = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as unknown as Log;
  const bridge = new MatterBridge(matter, true, seed => seed);
  const outlet = {
    id: 'device',
    uuids: ['device-switch'],
    accessories: () => [{ UUID: 'device-switch' }],
    publish: async () => undefined,
  } as unknown as MatterOutlet;

  await assert.rejects(bridge.sync([outlet], new Set(['device']), log), /temporary Matter failure/);
  assert.equal(bridge.get('device'), undefined);

  await bridge.sync([outlet], new Set(['device']), log);
  assert.equal(attempts, 2);
  assert.equal(bridge.get('device'), outlet);
});


void test('an outlet that already started without the Tuya Cloud is not registered a second time', async () => {
  const registered: string[] = [];
  const matter: MatterApi = {
    deviceTypes: {},
    registerPlatformAccessories: (_plugin, _platform, list) => { registered.push(...(list as { UUID: string }[]).map(item => item.UUID)); return Promise.resolve(); },
    unregisterPlatformAccessories: () => Promise.reject(new Error('nothing to remove')),
    updateAccessoryState: () => Promise.resolve(),
  };
  const log = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as unknown as Log;
  const bridge = new MatterBridge(matter, true, seed => seed);
  const first = setup(true).outlet;
  const adding = bridge.add([first], log);
  const syncing = bridge.sync([setup(true).outlet], new Set(['device1']), log);
  await Promise.all([adding, syncing]);
  assert.deepEqual(registered, ['matter:device1:switch_1']);
  assert.equal(bridge.get('device1'), first);
});

void test('serializes overlapping Matter syncs so removals follow registrations', async () => {
  let finishRegistration!: () => void;
  const registration = new Promise<void>(resolve => {
    finishRegistration = resolve;
  });
  let registrations = 0;
  let removals = 0;
  const matter: MatterApi = {
    deviceTypes: { OnOffOutlet: {} },
    registerPlatformAccessories: () => {
      registrations += 1;
      return registration;
    },
    unregisterPlatformAccessories: () => {
      removals += 1;
      return Promise.resolve();
    },
    updateAccessoryState: () => Promise.resolve(),
  };
  const log = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as unknown as Log;
  const bridge = new MatterBridge(matter, true, seed => seed);
  const outlet = {
    id: 'device',
    uuids: ['device-switch'],
    accessories: () => [{ UUID: 'device-switch' }],
    publish: async () => undefined,
  } as unknown as MatterOutlet;

  const registering = bridge.sync([outlet], new Set(['device']), log);
  const removing = bridge.sync([], new Set(), log);
  await Promise.resolve();
  assert.equal(registrations, 1);
  assert.equal(removals, 0);

  finishRegistration();
  await registering;
  await removing;

  assert.equal(removals, 1);
  assert.equal(bridge.get('device'), undefined);
});


void test('does not start queued Matter registrations after shutdown', async () => {
  let finishRegistration!: () => void;
  const registration = new Promise<void>(resolve => {
    finishRegistration = resolve;
  });
  let registrations = 0;
  const matter: MatterApi = {
    deviceTypes: { OnOffOutlet: {} },
    registerPlatformAccessories: () => {
      registrations += 1;
      return registrations === 1 ? registration : Promise.resolve();
    },
    unregisterPlatformAccessories: () => Promise.resolve(),
    updateAccessoryState: () => Promise.resolve(),
  };
  const log = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as unknown as Log;
  const bridge = new MatterBridge(matter, true, seed => seed);
  const outlet = (id: string): MatterOutlet => ({
    id,
    uuids: [`${id}-switch`],
    accessories: () => [{ UUID: `${id}-switch` }],
    publish: async () => undefined,
  }) as unknown as MatterOutlet;

  const first = bridge.sync([outlet('first')], new Set(['first', 'second']), log);
  const second = bridge.sync([outlet('second')], new Set(['first', 'second']), log);
  await Promise.resolve();
  assert.equal(registrations, 1);

  bridge.stop();
  finishRegistration();
  await first;
  await second;

  assert.equal(registrations, 1);
});
