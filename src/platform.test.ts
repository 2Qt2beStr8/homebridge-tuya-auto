import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Log, TuyaApi } from './tuya/api.js';
import { TuyaAutoPlatform, describeWithHint } from './platform.js';
import { TuyaCloudError, fetchDevices } from './tuya/devices.js';
import type { TuyaDevice } from './tuya/types.js';
import { ENERGY_FILE, energyOverview } from './energy-store.js';
import { ReportLog } from './local-report.js';
import { RUN_FILE, runOverview } from './run-store.js';
import { START_FILE, StartStore } from './start-store.js';
import type { StartData } from './start-store.js';

/** The storage folder of Homebridge in these tests. */
const storage = mkdtempSync(join(tmpdir(), 'tuya-auto-'));
after(() => { rmSync(storage, { recursive: true, force: true }); });

test('does not apply an in-flight cloud refresh after shutdown', async () => {
  type DeviceListResponse = {
    success: true;
    result: Array<{
      id: string;
      name: string;
      online: boolean;
      status: Array<{ code: string; value: boolean }>;
    }>;
  };
  let resolve!: (value: DeviceListResponse) => void;
  const pending = new Promise<DeviceListResponse>(done => {
    resolve = done;
  });
  const cloud = { get: () => pending } as unknown as TuyaApi;
  const log = {
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    debug: () => undefined,
  } as unknown as Log;

  let updates = 0;
  const platform = Object.create(TuyaAutoPlatform.prototype) as TuyaAutoPlatform;
  Object.assign(platform, {
    stopped: false,
    refreshing: false,
    known: new Set(['device']),
    appliances: new Map(),
    counters: new Map(),
    handlers: new Map([['device', { update: () => { updates += 1; } }]]),
    matter: { get: () => undefined },
    links: new Map(),
    waiting: new Map(),
    localLatest: new Map(),
    states: new Map(),
  });

  const target = platform as unknown as {
    stopped: boolean;
    refresh: (api: TuyaApi, logger: Log, homeIds: string[]) => Promise<void>;
  };
  const refreshing = target.refresh(cloud, log, ['home']);
  target.stopped = true;
  resolve({
    success: true,
    result: [{ id: 'device', name: 'Device', online: true, status: [{ code: 'switch', value: true }] }],
  });
  await refreshing;

  assert.equal(updates, 0);
});


test('does not reconnect with a refreshed local key after shutdown', async () => {
  type LocalKeyResponse = { success: true; result: { local_key: string } };
  let resolve!: (value: LocalKeyResponse) => void;
  const pending = new Promise<LocalKeyResponse>(done => {
    resolve = done;
  });
  const cloud = { get: () => pending } as unknown as TuyaApi;
  const log = {
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    debug: () => undefined,
  } as unknown as Log;
  let stops = 0;
  let connections = 0;
  const link = { failedAttempts: 3, connected: false, stop: () => { stops += 1; } };
  const platform = Object.create(TuyaAutoPlatform.prototype) as TuyaAutoPlatform;
  Object.assign(platform, {
    stopped: false,
    known: new Set(['device']),
    cloud,
    cloudKeys: new Map([['device', { device: { id: 'device', name: 'Device' }, ip: '127.0.0.1', key: 'old-key-12345678', checkedAt: 0 }]]),
    links: new Map([['device', link]]),
    waiting: new Map(),
    localLatest: new Map(),
    localPending: new Set(),
    log,
    connectLocal: () => { connections += 1; },
  });

  const target = platform as unknown as {
    stopped: boolean;
    recheckKey: (deviceId: string, logger: Log) => void;
  };
  target.recheckKey('device', log);
  target.stopped = true;
  resolve({ success: true, result: { local_key: 'new-key-12345678' } });
  await new Promise<void>(done => setImmediate(done));

  assert.equal(stops, 0);
  assert.equal(connections, 0);
});


test('does not open a local link when its data-point lookup finishes after device removal', async () => {
  type DpResponse = { success: true; result: { properties: Array<{ code: string; dp_id: number }> } };
  let resolve!: (value: DpResponse) => void;
  const pending = new Promise<DpResponse>(done => {
    resolve = done;
  });
  const cloud = { get: () => pending } as unknown as TuyaApi;
  const log = {
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    debug: () => undefined,
  } as unknown as Log;
  const platform = Object.create(TuyaAutoPlatform.prototype) as TuyaAutoPlatform;
  const links = new Map<string, unknown>();
  Object.assign(platform, {
    stopped: false,
    known: new Set(['device']),
    cloud,
    links,
    dpIds: new Map(),
    localPending: new Set(['device']),
  });

  const target = platform as unknown as {
    known: Set<string>;
    beginLink: (device: TuyaDevice, ip: string, key: string, logger: Log) => void;
  };
  const device = {
    id: 'device',
    name: 'Device',
    schema: [{ code: 'switch_1', mode: 'rw', type: 'Boolean', property: {} }],
  } as unknown as TuyaDevice;
  target.beginLink(device, '127.0.0.1', '1234567890123456', log);
  target.known.clear();
  resolve({ success: true, result: { properties: [{ code: 'switch_1', dp_id: 1 }] } });
  await new Promise<void>(done => setImmediate(done));

  assert.equal(links.size, 0);
});


test('cleans per-device local state when a device is removed', () => {
  const platform = Object.create(TuyaAutoPlatform.prototype) as TuyaAutoPlatform;
  const localReports = new ReportLog();
  localReports.record('removed', ['switch_1'], 4000);
  localReports.record('current', ['switch_1'], 4000);
  const localPending = new Set(['removed', 'current']);
  const localSkipped = new Set(['removed', 'current']);
  const cloudKeys = new Map([['removed', {}], ['current', {}]]);
  const keyWarned = new Set(['removed', 'current']);
  const localLatest = new Map([['removed', new Map()], ['current', new Map()]]);
  let stoppedCounters = 0;
  const dpIds = new Map([['removed', new Map()], ['current', new Map()]]);
  const localSwitchFailures = new Map([['removed', 2], ['current', 1]]);
  const localSwitchOff = new Map([['removed', 1], ['current', 1]]);
  Object.assign(platform, {
    links: new Map(),
    keyRetryTimers: new Map(),
    localPending,
    localSkipped,
    cloudKeys,
    keyWarned,
    cloudOnline: new Map([['removed', true], ['current', true]]),
    localLatest,
    counters: new Map([['removed', { counter: { stop: () => { stoppedCounters += 1; } } }], ['current', { counter: { stop: () => { stoppedCounters += 10; } } }]]),
    dpIds,
    localSwitchFailures,
    localSwitchOff,
    localReports,
    discoveryWatches: new Map(),
    foundInNetwork: new Set(),
    discoveryHints: new Map(),
  });

  const target = platform as unknown as { stopRemovedLinks: (devices: TuyaDevice[]) => void };
  target.stopRemovedLinks([{ id: 'current' } as TuyaDevice]);

  assert.equal(localPending.has('removed'), false);
  assert.equal(localPending.has('current'), true);
  assert.equal(localSkipped.has('removed'), false);
  assert.equal(cloudKeys.has('removed'), false);
  assert.equal(keyWarned.has('removed'), false);
  assert.equal(localLatest.has('removed'), false);
  assert.equal(stoppedCounters, 1, 'only the removed outlet is no longer counted');
  assert.equal(dpIds.has('removed'), false);
  assert.equal(localSwitchFailures.has('removed'), false);
  assert.equal(localSwitchOff.has('removed'), false);
  assert.equal(localReports.reportedSince('removed', 'switch_1', 1000), false);
  assert.equal(localReports.reportedSince('current', 'switch_1', 1000), true);
});


test('after two unconfirmed local commands the cloud switches for ten minutes, although the device keeps reporting', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  let sent = 0;
  const platform = Object.create(TuyaAutoPlatform.prototype) as TuyaAutoPlatform;
  Object.assign(platform, {
    stopped: false,
    log: { warn: () => undefined, debug: () => undefined },
    localSwitchFailures: new Map(),
    localSwitchOff: new Map(),
    localReports: new ReportLog(),
    waiting: new Map(),
    localLatest: new Map(),
    dpIds: new Map([['device', new Map([['switch_1', 1]])]]),
    links: new Map([['device', { connected: true, setDps: () => { sent += 1; return true; } }]]),
    applyStatus: () => undefined,
    confirmLocal: () => Promise.resolve(false),
  });
  const target = platform as unknown as {
    applyLocal: (deviceId: string, status: Array<{ code: string; value: boolean }>) => void;
    switchLocally: (device: { id: string; name: string }, code: string, value: boolean) => Promise<boolean>;
  };
  const press = async (): Promise<void> => {
    assert.equal(await target.switchLocally({ id: 'device', name: 'Device' }, 'switch_1', true), false);
    target.applyLocal('device', [{ code: 'switch_1', value: false }]);
  };
  await press();
  await press();
  await press();
  assert.equal(sent, 2);
  t.mock.timers.setTime(1_000_000 + 600_000);
  await press();
  await press();
  assert.equal(sent, 3, 'one new try, then the cloud again');
});

test('a device that answers locally is shown as reachable although the cloud calls it offline', () => {
  const link = { connected: true };
  const platform = Object.create(TuyaAutoPlatform.prototype) as TuyaAutoPlatform;
  Object.assign(platform, {
    stopped: false,
    localReports: new ReportLog(),
    waiting: new Map(),
    localLatest: new Map(),
    states: new Map([['device', { online: false, status: [] }]]),
    appliances: new Map(),
    counters: new Map(),
    handlers: new Map([['device', { update: () => undefined }]]),
    matter: { get: () => undefined },
    links: new Map([['device', link]]),
  });
  type State = { online: boolean; status: unknown[] };
  const target = platform as unknown as {
    states: Map<string, State>;
    applyLocal: (deviceId: string, status: Array<{ code: string; value: boolean }>) => void;
    applyStatus: (deviceId: string, status: undefined, online: boolean) => void;
    withLocal: (deviceId: string, state: State) => State;
  };
  target.applyLocal('device', [{ code: 'switch_1', value: true }]);
  assert.equal(target.states.get('device')?.online, true);
  target.applyStatus('device', undefined, false);
  assert.equal(target.states.get('device')?.online, true);
  assert.equal(target.withLocal('device', { online: false, status: [] }).online, true);
  link.connected = false;
  assert.equal(target.withLocal('device', { online: false, status: [] }).online, false);
  target.applyStatus('device', undefined, false);
  assert.equal(target.states.get('device')?.online, false);
});

test('merges partial MQTT status reports without dropping other data points', async () => {
  const updates: Array<{ online: boolean; status: Array<{ code: string; value: unknown }> }> = [];
  const matterUpdates: Array<{ online: boolean; status: Array<{ code: string; value: unknown }> }> = [];
  const previous = {
    online: true,
    status: [
      { code: 'switch_1', value: true },
      { code: 'cur_power', value: 125 },
      { code: 'cur_voltage', value: 2300 },
    ],
  };
  const platform = Object.create(TuyaAutoPlatform.prototype) as TuyaAutoPlatform;
  Object.assign(platform, {
    stopped: false,
    states: new Map([['device', previous]]),
    appliances: new Map(),
    counters: new Map(),
    handlers: new Map([['device', { update: (state: typeof previous) => { updates.push(state); } }]]),
    matter: { get: () => ({ update: async (state: typeof previous) => { matterUpdates.push(state); } }) },
    links: new Map(),
    waiting: new Map(),
    localLatest: new Map(),
  });

  const target = platform as unknown as {
    applyStatus: (id: string, status: Array<{ code: string; value: unknown }>, online: boolean | undefined) => void;
    states: Map<string, typeof previous>;
  };
  target.applyStatus('device', [{ code: 'cur_power', value: 0 }], undefined);
  await new Promise<void>(resolve => setImmediate(resolve));

  const current = target.states.get('device');
  assert.deepEqual(current?.status, [
    { code: 'switch_1', value: true },
    { code: 'cur_power', value: 0 },
    { code: 'cur_voltage', value: 2300 },
  ]);
  assert.equal(current?.online, true);
  assert.equal(updates.length, 1);
  assert.equal(matterUpdates.length, 1);
  assert.deepEqual(updates[0], current);
  assert.deepEqual(matterUpdates[0], current);
});

test('applies device online state from MQTT without discarding its last readings', () => {
  const previous = {
    online: true,
    status: [{ code: 'temp_current', value: 21.5 }, { code: 'humidity_value', value: 48 }],
  };
  const platform = Object.create(TuyaAutoPlatform.prototype) as TuyaAutoPlatform;
  Object.assign(platform, {
    stopped: false,
    states: new Map([['sensor', previous]]),
    appliances: new Map(),
    counters: new Map(),
    handlers: new Map([['sensor', { update: () => undefined }]]),
    matter: { get: () => undefined },
    links: new Map(),
    waiting: new Map(),
    localLatest: new Map(),
  });

  const target = platform as unknown as {
    applyStatus: (id: string, status: undefined, online: boolean) => void;
    states: Map<string, typeof previous>;
  };
  target.applyStatus('sensor', undefined, false);

  assert.deepEqual(target.states.get('sensor'), {
    online: false,
    status: previous.status,
  });
});

test('a schema that Tuya does not give at the start keeps the outlet in Matter, and the outlet works after a later try', async () => {
  let schemaFails = true;
  const spec = { functions: [{ code: 'switch_1', type: 'Boolean', values: '{}' }], status: [{ code: 'switch_1', type: 'Boolean', values: '{}' }] };
  const cloud = {
    uid: 'user',
    get: (path: string): Promise<unknown> => {
      if (path.endsWith('/homes')) {
        return Promise.resolve({ success: true, result: [{ home_id: 1 }] });
      }
      if (path.endsWith('/homes/1/devices')) {
        return Promise.resolve({
          success: true,
          result: ['a', 'b'].map(id => ({ id, name: id, category: 'cz', online: true, status: [{ code: 'switch_1', value: true }] })),
        });
      }
      return Promise.resolve(path.includes('/devices/a/') && schemaFails ? { success: false, code: 500, msg: 'system error' } : { success: true, result: spec });
    },
  } as unknown as TuyaApi;
  const removed: string[] = [];
  const registered: string[] = [];
  const ids = (list: object[]): string[] => list.map(item => (item as { UUID: string }).UUID);
  const matter = {
    deviceTypes: {},
    registerPlatformAccessories: (_plugin: string, _platform: string, list: object[]) => { registered.push(...ids(list)); return Promise.resolve(); },
    unregisterPlatformAccessories: (_plugin: string, _platform: string, list: object[]) => { removed.push(...ids(list)); return Promise.resolve(); },
    updateAccessoryState: () => Promise.resolve(),
  };
  const api = { matter, hap: { Service: {}, Characteristic: {}, uuid: { generate: (seed: string) => seed } }, on: () => undefined };
  const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined };
  const config = { platform: 'TuyaAuto', accessId: 'x', accessKey: 'x', username: 'x', password: 'x', matter: true };
  const platform = new TuyaAutoPlatform(quiet as never, config, api as never);
  platform.configureMatterAccessory({ UUID: 'matter:a:switch_1' });
  platform.configureMatterAccessory({ UUID: 'matter:b:switch_1' });
  const target = platform as unknown as {
    schemaRetryAt: number | undefined;
    sync: (cloud: TuyaApi, log: Log, devices: TuyaDevice[]) => void;
    refresh: (cloud: TuyaApi, log: Log, homeIds: string[]) => Promise<void>;
  };
  const log = quiet as unknown as Log;
  const settle = (): Promise<void> => new Promise(done => setTimeout(done, 10));

  target.sync(cloud, log, (await fetchDevices(cloud, log)).devices);
  await settle();
  assert.deepEqual(removed, []);
  assert.deepEqual(registered, ['matter:b:switch_1']);
  assert.ok(target.schemaRetryAt !== undefined);

  schemaFails = false;
  await target.refresh(cloud, log, ['1']);
  await settle();
  assert.deepEqual(registered, ['matter:b:switch_1'], 'not before the time has come');

  target.schemaRetryAt = 0;
  await target.refresh(cloud, log, ['1']);
  await settle();
  assert.deepEqual(registered, ['matter:b:switch_1', 'matter:a:switch_1']);
  assert.deepEqual(removed, []);
  assert.equal(target.schemaRetryAt, undefined);
});

/** A platform with outlets a, b, ... in Matter. Tuya refuses the schema of the device in `failing`. */
function matterSetup(ids: string[], failing: string, cachedIds: string[]): {
  target: { schemaRetryAt: number | undefined; sync: (cloud: TuyaApi, log: Log, devices: TuyaDevice[]) => void };
  cloud: TuyaApi;
  log: Log;
  warnings: string[];
  removed: string[];
} {
  const spec = { functions: [{ code: 'switch_1', type: 'Boolean', values: '{}' }], status: [{ code: 'switch_1', type: 'Boolean', values: '{}' }] };
  const cloud = {
    uid: 'user',
    get: (path: string): Promise<unknown> => {
      if (path.endsWith('/homes')) {
        return Promise.resolve({ success: true, result: [{ home_id: 1 }] });
      }
      if (path.endsWith('/homes/1/devices')) {
        return Promise.resolve({ success: true, result: ids.map(id => ({ id, name: id, category: 'cz', online: true, status: [{ code: 'switch_1', value: true }] })) });
      }
      return Promise.resolve(path.includes(`/devices/${failing}/`) ? { success: false, code: 2009, msg: 'not support this device' } : { success: true, result: spec });
    },
  } as unknown as TuyaApi;
  const removed: string[] = [];
  const warnings: string[] = [];
  const matter = {
    deviceTypes: {},
    registerPlatformAccessories: () => Promise.resolve(),
    unregisterPlatformAccessories: (_plugin: string, _platform: string, list: object[]) => {
      removed.push(...list.map(item => (item as { UUID: string }).UUID));
      return Promise.resolve();
    },
    updateAccessoryState: () => Promise.resolve(),
  };
  const api = { matter, hap: { Service: {}, Characteristic: {}, uuid: { generate: (seed: string) => seed } }, on: () => undefined };
  const log = { info: () => undefined, warn: (text: string) => { warnings.push(text); }, error: () => undefined, debug: () => undefined } as unknown as Log;
  const config = { platform: 'TuyaAuto', accessId: 'x', accessKey: 'x', username: 'x', password: 'x', matter: true };
  const platform = new TuyaAutoPlatform(log as never, config, api as never);
  for (const id of cachedIds) {
    platform.configureMatterAccessory({ UUID: `matter:${id}:switch_1`, context: { deviceId: id } });
  }
  return { target: platform as unknown as ReturnType<typeof matterSetup>['target'], cloud, log, warnings, removed };
}

const shortly = (): Promise<void> => new Promise(done => setTimeout(done, 10));

test('a device without a schema keeps its own Matter accessory only, and is reported once', async () => {
  const { target, cloud, log, warnings, removed } = matterSetup(['infrared', 'outlet'], 'infrared', ['infrared', 'outlet', 'gone']);
  for (let i = 0; i < 3; i += 1) {
    target.sync(cloud, log, (await fetchDevices(cloud, log)).devices);
    await shortly();
  }
  assert.deepEqual(removed, ['matter:gone:switch_1']);
  assert.equal(warnings.length, 1);
});

test('an empty device list in between does not cancel the next try to read a missing schema', async () => {
  const { target, cloud, log } = matterSetup(['a'], 'a', []);
  target.sync(cloud, log, (await fetchDevices(cloud, log)).devices);
  await shortly();
  assert.ok(target.schemaRetryAt !== undefined);
  target.sync(cloud, log, []);
  await shortly();
  assert.ok(target.schemaRetryAt !== undefined);
});

test('a used-up quota is explained, an unknown error is passed on as it is', () => {
  assert.match(describeWithHint(new TuyaCloudError('no quota', 28841004)), /^no quota The monthly number of requests .*next month\.$/);
  assert.equal(describeWithHint(new TuyaCloudError('strange', 99999)), 'strange');
  assert.equal(describeWithHint(new Error('timeout')), 'timeout');
});

test('while live updates arrive, only every fifth status update is done', () => {
  const mqtt = { live: false };
  const platform = Object.create(TuyaAutoPlatform.prototype) as TuyaAutoPlatform;
  Object.assign(platform, { mqtt, skippedRefreshes: 0, schemaRetryAt: undefined });
  const target = platform as unknown as { schemaRetryAt: number | undefined; skipRefresh: () => boolean };
  const ticks = (count: number): boolean[] => Array.from({ length: count }, () => target.skipRefresh());
  assert.deepEqual(ticks(3), [false, false, false]);
  mqtt.live = true;
  assert.deepEqual(ticks(6), [true, true, true, true, false, true]);
  target.schemaRetryAt = 0;
  assert.deepEqual(ticks(1), [false], 'a missing schema is not kept waiting');
  target.schemaRetryAt = undefined;
  mqtt.live = false;
  assert.deepEqual(ticks(1), [false]);
});

test('a regular status update closes a gap of the live updates and reads a local key again after the connection kept failing', async () => {
  const steps: string[] = [];
  const stopped: string[] = [];
  const connected: string[] = [];
  const cloud = {
    get: (path: string): Promise<unknown> => {
      steps.push(path.includes('/homes/') ? 'status' : 'key');
      return Promise.resolve(path.includes('/homes/') ? { success: true, result: [{ id: 'device', name: 'Device', category: 'cz', online: true, status: [{ code: 'switch_1', value: true }] }] } : { success: true, result: { local_key: 'new-key-12345678' } });
    },
  } as unknown as TuyaApi;
  const log = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as unknown as Log;
  const platform = Object.create(TuyaAutoPlatform.prototype) as TuyaAutoPlatform;
  Object.assign(platform, {
    stopped: false,
    log,
    mqtt: { catchUp: () => { steps.push('before'); return () => { steps.push('after'); }; } },
    cloud,
    known: new Set(['device']),
    states: new Map(),
    appliances: new Map(),
    counters: new Map(),
    handlers: new Map(),
    matter: { get: () => undefined },
    cloudKeys: new Map([['device', { device: { id: 'device', name: 'Device' }, ip: undefined, key: 'old-key-12345678', checkedAt: 0 }]]),
    links: new Map([['device', { failedAttempts: 3, connected: false, stop: () => { stopped.push('device'); } }]]),
    waiting: new Map(),
    localLatest: new Map(),
    cloudOnline: new Map(),
    localPending: new Set(),
    connectLocal: (_device: unknown, _ip: unknown, key: string) => { connected.push(key); },
  });
  await (platform as unknown as { refresh: (cloud: TuyaApi, log: Log, homeIds: string[]) => Promise<void> }).refresh(cloud, log, ['1']);
  await shortly();
  assert.deepEqual(steps, ['before', 'status', 'after', 'key']);
  assert.deepEqual(stopped, ['device']);
  assert.deepEqual(connected, ['new-key-12345678']);
});

interface StatusTarget {
  states: Map<string, { online: boolean; status: { code: string; value: unknown }[] }>;
  refresh: (cloud: TuyaApi, log: Log, homeIds: string[]) => Promise<void>;
  applyLiveUpdate: (update: object) => void;
  applyLocal: (deviceId: string, status: object[]) => void;
  localEnded: (deviceId: string) => void;
  reportRefreshFailure: (text: string, log: Log) => void;
}

/** A platform with one switch called d. `link` stands for its local connection. */
function statusSetup(link = { connected: false }): { target: StatusTarget; log: Log; warnings: string[]; infos: string[] } {
  const warnings: string[] = [];
  const infos: string[] = [];
  const log = { info: (text: string) => { infos.push(text); }, warn: (text: string, ...args: unknown[]) => { warnings.push([text, ...args].join(' ')); }, error: () => undefined, debug: () => undefined } as unknown as Log;
  const platform = Object.create(TuyaAutoPlatform.prototype) as TuyaAutoPlatform;
  Object.assign(platform, {
    stopped: false, log, known: new Set(['d']), cloudKeys: new Map(), links: new Map([['d', link]]), waiting: new Map(),
    localLatest: new Map(), cloudOnline: new Map([['d', true]]),
    localReports: { record: () => undefined }, matter: { get: () => undefined },
    states: new Map([['d', { online: true, status: [{ code: 'switch_1', value: false }] }]]),
    appliances: new Map(),
    counters: new Map(),
    handlers: new Map([['d', { rename: () => undefined, update: () => undefined }]]),
  });
  return { target: platform as unknown as StatusTarget, log, warnings, infos };
}

const homeAnswer = (on: boolean, online = true): object => ({ success: true, result: [{ id: 'd', name: 'D', category: 'cz', online, status: [{ code: 'switch_1', value: on }] }] });

test('a live message that arrives while the status is being read is newer than the answer', async () => {
  const { target, log } = statusSetup();
  let resolve!: (value: object) => void;
  const cloud = { get: () => new Promise(done => { resolve = done; }) } as unknown as TuyaApi;
  const running = target.refresh(cloud, log, ['1']);
  target.applyLiveUpdate({ deviceId: 'd', status: [{ code: 'switch_1', value: true }] });
  target.applyLiveUpdate({ deviceId: 'd', online: false });
  resolve(homeAnswer(false));
  await running;
  assert.deepEqual(target.states.get('d'), { online: false, name: 'D', status: [{ code: 'switch_1', value: true }] });
  const next = target.refresh(cloud, log, ['1']);
  resolve(homeAnswer(false));
  await next;
  assert.equal(target.states.get('d')?.status[0]?.value, false, 'older messages do not count for the next answer');
});

test('when the local connection ends, the word of the Tuya Cloud counts, and the first report after a reconnect is taken over', () => {
  const link = { connected: true };
  const { target } = statusSetup(link);
  target.applyLocal('d', [{ code: 'switch_1', value: false }]);
  target.applyLiveUpdate({ deviceId: 'd', online: false });
  assert.equal(target.states.get('d')?.online, true, 'the device answers locally');
  link.connected = false;
  target.localEnded('d');
  assert.equal(target.states.get('d')?.online, false);
  link.connected = true;
  target.applyLocal('d', [{ code: 'switch_1', value: false }]);
  assert.equal(target.states.get('d')?.online, true);
});

test('a deleted home does not stop the status updates of the others', async () => {
  const { target, log } = statusSetup();
  const homeIds = ['7654321', '1'];
  const answer = (path: string): object => {
    if (path.endsWith('/homes')) return { success: true, result: [{ home_id: 1 }] };
    return path.includes('/homes/7654321/') ? { success: false, code: 1106, msg: 'permission deny' } : homeAnswer(true);
  };
  await target.refresh({ uid: 'u', get: (path: string) => Promise.resolve(answer(path)) } as unknown as TuyaApi, log, homeIds);
  assert.equal(target.states.get('d')?.status[0]?.value, true);
  assert.deepEqual(homeIds, ['1']);
});

test('a refused home that still exists, and a network error, fail as before without the ID of the home', async () => {
  const { target, log } = statusSetup();
  for (const [code, reads] of [[1106, 1], [-1, 0]] as const) {
    let lists = 0;
    const cloud = { uid: 'u', get: (path: string) => {
      if (path.endsWith('/homes')) lists += 1;
      return Promise.resolve(path.endsWith('/homes') ? { success: true, result: [{ home_id: 7654321 }] } : { success: false, code, msg: 'refused' });
    } } as unknown as TuyaApi;
    await assert.rejects(target.refresh(cloud, log, ['7654321']), (error: Error) => error.message.includes('refused') && !error.message.includes('7654321'));
    assert.equal(lists, reads);
  }
});

test('the same failure of the status updates is reported once an hour, and the end of it once', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const { target, log, warnings, infos } = statusSetup();
  for (let i = 0; i < 40; i += 1) {
    target.reportRefreshFailure('no network', log);
    t.mock.timers.tick(120_000);
  }
  assert.equal(warnings.length, 2);
  target.reportRefreshFailure('quota', log);
  assert.equal(warnings.length, 3);
  const cloud = { get: () => Promise.resolve(homeAnswer(true)) } as unknown as TuyaApi;
  await target.refresh(cloud, log, ['1']);
  await target.refresh(cloud, log, ['1']);
  assert.deepEqual(infos, ['Status updates work again.']);
});

test('an app account without devices is explained at the start', async () => {
  const warnings: string[] = [];
  const log = { info: () => undefined, warn: (text: string) => { warnings.push(text); }, error: () => undefined, debug: () => undefined } as unknown as Log;
  const answers: [string, object][] = [
    ['/authorized-login', { access_token: 'a', refresh_token: 'r', uid: 'u', expire_time: 7200 }],
    ['/homes', []],
  ];
  const original = globalThis.fetch;
  globalThis.fetch = ((url: URL) => {
    const result = answers.find(([end]) => url.pathname.endsWith(end))?.[1];
    return Promise.resolve(new Response(JSON.stringify(result ? { success: true, result } : { success: false, code: 1, msg: 'none' })));
  }) as unknown as typeof fetch;
  const listeners = new Map<string, () => void>();
  const api = { hap: { Service: {}, Characteristic: {}, uuid: { generate: (seed: string) => seed } }, on: (name: string, listener: () => void) => { listeners.set(name, listener); } };
  try {
    new TuyaAutoPlatform(log as never, { platform: 'TuyaAuto', accessId: 'x', accessKey: 'x', username: 'x', password: 'x' }, api as never);
    listeners.get('didFinishLaunching')?.();
    for (let i = 0; i < 100 && warnings.length === 0; i += 1) {
      await shortly();
    }
  } finally {
    listeners.get('shutdown')?.();
    globalThis.fetch = original;
  }
  assert.match(warnings[0] ?? '', /lists no devices.*Link App Account/);
});

interface FakeSensorAccessory { UUID: string; displayName: string; context: Record<string, unknown>; services: Map<string, Map<string, unknown>> }

/** A platform with an outlet in Matter whose appliance is watched. Homebridge starts with `cached`. */
function applianceSetup(setting: boolean | object, cached: FakeSensorAccessory[] = [], more: object = {}): {
  target: { links: Map<string, object>; cloud: TuyaApi };
  sync: (cloud: TuyaApi, log: Log, devices: TuyaDevice[]) => void;
  live: (update: object) => void;
  registered: FakeSensorAccessory[];
  unregistered: FakeSensorAccessory[];
  make: (name: string, uuid: string) => FakeSensorAccessory;
  log: Log;
  lines: string[];
  /** How often Homebridge was asked to save its accessories. */
  saves: () => number;
  shutdown: () => void;
} {
  let saved = 0;
  class Accessory implements FakeSensorAccessory {
    context: Record<string, unknown> = {};
    services = new Map<string, Map<string, unknown>>();
    constructor(public displayName: string, public UUID: string) {}
    getService(type: string): unknown { return this.find(type); }
    removeService(): void { this.services.delete('OccupancySensor:finished'); }
    getServiceById(type: string, id: string): unknown { return this.find(`${type}:${id}`); }
    addService(type: string, _name?: string, id?: string): unknown {
      this.services.set(id === undefined ? type : `${type}:${id}`, new Map());
      return this.find(id === undefined ? type : `${type}:${id}`);
    }
    private find(key: string): unknown {
      const values = this.services.get(key);
      if (!values) return undefined;
      const service = {
        setCharacteristic: (name: string, value: unknown) => { values.set(String(name), value); return service; },
        updateCharacteristic: (name: string, value: unknown) => { values.set(String(name), value); return service; },
        addOptionalCharacteristic: () => undefined,
        getCharacteristic: (name: string) => ({ onGet: () => undefined, value: values.get(String(name)) }),
      };
      return service;
    }
  }
  const registered: FakeSensorAccessory[] = [];
  const unregistered: FakeSensorAccessory[] = [];
  const lines: string[] = [];
  const write = (text: string, ...args: unknown[]): void => { lines.push(args.reduce<string>((line, arg) => line.replace(/%[sd]/, String(arg)), text)); };
  const log = { info: write, warn: write, error: write, debug: () => undefined } as unknown as Log;
  const names = { Manufacturer: 'Manufacturer', Model: 'Model', SerialNumber: 'SerialNumber', Name: 'Name', ConfiguredName: 'ConfiguredName', StatusActive: 'StatusActive' };
  const occupancy = Object.assign(() => undefined, { toString: () => 'OccupancyDetected', OCCUPANCY_DETECTED: 1, OCCUPANCY_NOT_DETECTED: 0 });
  const listeners = new Map<string, () => void>();
  const matter = { deviceTypes: {}, registerPlatformAccessories: () => Promise.resolve(), unregisterPlatformAccessories: () => Promise.resolve(), updateAccessoryState: () => Promise.resolve() };
  const api = {
    matter,
    user: { storagePath: () => storage },
    hap: { Service: { AccessoryInformation: 'AccessoryInformation', OccupancySensor: 'OccupancySensor' }, Characteristic: { ...names, OccupancyDetected: occupancy }, uuid: { generate: (seed: string) => seed } },
    platformAccessory: Accessory,
    on: (name: string, listener: () => void) => { listeners.set(name, listener); },
    registerPlatformAccessories: (_plugin: string, _platform: string, list: FakeSensorAccessory[]) => { registered.push(...list); },
    unregisterPlatformAccessories: (_plugin: string, _platform: string, list: FakeSensorAccessory[]) => { unregistered.push(...list); },
    updatePlatformAccessories: () => { saved += 1; },
  };
  const config = { platform: 'TuyaAuto', accessId: 'x', accessKey: 'x', username: 'x', password: 'x', matter: true, ...more, devices: [{ name: 'lamp', ...(typeof setting === 'boolean' ? { appliance: setting } : setting) }] };
  const platform = new TuyaAutoPlatform(log as never, config, api as never);
  for (const accessory of cached) {
    platform.configureAccessory(accessory as never);
  }
  const target = platform as unknown as { sync: (cloud: TuyaApi, log: Log, devices: TuyaDevice[]) => void; applyLiveUpdate: (update: object) => void; links: Map<string, object>; cloud: TuyaApi };
  return {
    target,
    sync: (cloud, logger, devices) => { target.sync(cloud, logger, devices); },
    live: update => { target.applyLiveUpdate(update); },
    registered, unregistered, log, lines,
    make: (name, uuid) => new Accessory(name, uuid),
    saves: () => saved,
    shutdown: () => { listeners.get('shutdown')?.(); },
  };
}

function lamp(name = 'lamp', schemaMissing?: string): TuyaDevice {
  const point = (code: string, type: string, property: Record<string, unknown>): object => ({ code, type, mode: 'rw', property });
  return {
    id: 'lamp-id', name, category: 'cz', online: true, productId: 'p', productName: 'Outlet', ownerId: 'o',
    schema: schemaMissing ? [] : [point('switch_1', 'Boolean', {}), point('cur_power', 'Integer', { unit: 'W', scale: 1, min: 0, max: 50000 }), point('cur_voltage', 'Integer', { unit: 'V', scale: 1, min: 0, max: 5000 }), point('cur_current', 'Integer', { unit: 'mA', scale: 0, min: 0, max: 30000 })],
    status: [{ code: 'switch_1', value: false }, { code: 'cur_power', value: 0 }],
    ...(schemaMissing ? { schemaMissing } : {}),
  } as unknown as TuyaDevice;
}

const noCloud = {} as TuyaApi;
const sensor = (accessory: FakeSensorAccessory | undefined, id: string): unknown => accessory?.services.get(`OccupancySensor:${id}`)?.get('OccupancyDetected');

test('a watched outlet in Matter gets its own sensors, which follow the power and are cleared again', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { sync, live, registered, unregistered, log, lines, shutdown } = applianceSetup(true);
  sync(noCloud, log, [lamp()]);
  assert.deepEqual(registered.map(item => item.UUID), ['appliance:lamp-id']);
  const [accessory] = registered;
  assert.equal(accessory?.services.get('OccupancySensor:running')?.get('ConfiguredName'), 'Running lamp');
  assert.deepEqual([sensor(accessory, 'running'), sensor(accessory, 'finished')], [0, 0]);

  live({ deviceId: 'lamp-id', status: [{ code: 'switch_1', value: true }, { code: 'cur_power', value: 32 }] });
  t.mock.timers.tick(10_000);
  assert.deepEqual([sensor(accessory, 'running'), sensor(accessory, 'finished')], [1, 0]);

  sync(noCloud, log, [lamp('Reading lamp')]);
  assert.equal(accessory?.services.get('OccupancySensor:finished')?.get('ConfiguredName'), 'Finished Reading lamp');
  sync(noCloud, log, [lamp('Reading lamp', 'code 1: later')]);
  assert.equal(unregistered.length, 0, 'the sensors stay while the device exists');

  live({ deviceId: 'lamp-id', status: [{ code: 'switch_1', value: false }] });
  assert.deepEqual([sensor(accessory, 'running'), sensor(accessory, 'finished')], [0, 1]);
  t.mock.timers.tick(600_000);
  assert.deepEqual([sensor(accessory, 'running'), sensor(accessory, 'finished')], [0, 0]);
  assert.equal(lines.filter(line => line.includes('is running') || line.includes('has finished')).length, 2);

  sync(noCloud, log, [{ ...lamp(), id: 'other-id', name: 'other' }]);
  assert.deepEqual(unregistered.map(item => item.UUID), ['appliance:lamp-id']);
  shutdown();
});

test('the sensors of an appliance are kept over a restart without its schema, and removed when the setting is turned off', () => {
  const before = applianceSetup(true);
  before.sync(noCloud, before.log, [lamp()]);
  before.shutdown();

  const waiting = applianceSetup(true, before.registered);
  waiting.sync(noCloud, waiting.log, [lamp('lamp', 'code 1: later')]);
  assert.deepEqual([waiting.registered, waiting.unregistered], [[], []]);
  waiting.shutdown();

  const off = applianceSetup(false, before.registered);
  off.sync(noCloud, off.log, [lamp()]);
  assert.deepEqual(off.unregistered.map(item => item.UUID), ['appliance:lamp-id']);
  off.shutdown();
});

test('an outlet that does not measure its power cannot be watched', () => {
  const { sync, registered, log, lines, shutdown } = applianceSetup(true);
  const plain = lamp();
  plain.schema = plain.schema.filter(item => item.code === 'switch_1');
  sync(noCloud, log, [{ ...plain, category: 'cz' }]);
  assert.equal(registered.some(item => item.UUID.startsWith('appliance:')), false);
  assert.equal(lines.some(line => line.includes('does not report its power')), true);
  shutdown();
});

/** A cloud that remembers the commands. The outlet obeys, and its state can be read. */
function obeyingCloud(): { cloud: TuyaApi; commands: unknown[] } {
  const commands: unknown[] = [];
  let on = true;
  const cloud = {
    post: (_path: string, body: { commands: { code: string; value: boolean }[] }) => {
      commands.push(...body.commands);
      on = body.commands[0]?.value ?? on;
      return Promise.resolve({ success: true, result: true });
    },
    get: () => Promise.resolve({ success: true, result: [{ code: 'switch_1', value: on }] }),
  } as unknown as TuyaApi;
  return { cloud, commands };
}

async function pass(t: TestContext, seconds: number, step = 1): Promise<void> {
  for (let done = 0; done < seconds; done += step) {
    t.mock.timers.tick(step * 1000);
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  }
}

const turnedOn = (power: number): object => ({ deviceId: 'lamp-id', status: [{ code: 'switch_1', value: true }, { code: 'cur_power', value: power }] });

test('without these settings there are no sensors, and the plugin never switches an outlet off by itself', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { target, sync, live, registered, log, shutdown } = applianceSetup({ shownThrough: 'matter' });
  const { cloud, commands } = obeyingCloud();
  target.cloud = cloud;
  sync(cloud, log, [lamp()]);
  await pass(t, 1);
  live(turnedOn(20_000));
  await pass(t, 3600, 60);
  live(turnedOn(5));
  await pass(t, 48 * 3600, 600);
  assert.deepEqual([registered, commands], [[], []]);
  shutdown();
});

test('an outlet that was left on is reported and, if wanted, switched off and checked', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  for (const [action, expected] of [['tell', []], ['off', [{ code: 'switch_1', value: false }]]] as const) {
    const { target, sync, live, registered, log, lines, shutdown } = applianceSetup({ maxOnMinutes: 180, maxOnAction: action });
    const { cloud, commands } = obeyingCloud();
    target.cloud = cloud;
    sync(cloud, log, [lamp()]);
    await pass(t, 1);
    assert.deepEqual([...(registered[0]?.services.keys() ?? [])], ['AccessoryInformation', 'OccupancySensor:leftOn']);
    live(turnedOn(900));
    await pass(t, 179 * 60, 60);
    assert.deepEqual([commands.length, sensor(registered[0], 'leftOn')], [0, 0]);
    await pass(t, 80);
    assert.deepEqual(commands, expected);
    assert.equal(sensor(registered[0], 'leftOn'), 1);
    assert.equal(lines.some(line => line.includes('turned off (changed outside Matter)')), false);
    assert.equal(lines.filter(line => line.includes('The outlet confirmed it')).length, action === 'off' ? 1 : 0);
    if (action === 'tell') {
      live({ deviceId: 'lamp-id', status: [{ code: 'switch_1', value: false }] });
      assert.equal(sensor(registered[0], 'leftOn'), 0);
    } else {
      await pass(t, 600, 10);
      assert.equal(sensor(registered[0], 'leftOn'), 0, 'visible for ten minutes');
    }
    shutdown();
  }
});

test('the standby is switched off only with fresh readings, and not when the appliance runs again', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { target, sync, live, log, shutdown } = applianceSetup({ appliance: true, standbyOffMinutes: 10 });
  const { cloud, commands } = obeyingCloud();
  target.cloud = cloud;
  sync(cloud, log, [lamp()]);
  await pass(t, 1);
  live(turnedOn(15));
  await pass(t, 3600, 60);
  assert.equal(commands.length, 0, 'it has not run yet');
  live(turnedOn(20_000));
  await pass(t, 600, 10);
  live(turnedOn(15));
  await pass(t, 300, 10);
  await pass(t, 540, 10);
  live(turnedOn(20_000));
  await pass(t, 600, 10);
  assert.equal(commands.length, 0, 'a new run');
  live(turnedOn(15));
  await pass(t, 7200, 60);
  assert.equal(commands.length, 0, 'no local connection, so the reading may be old');
  target.links.set('lamp-id', { connected: true, stop: () => undefined });
  live(turnedOn(20_000));
  await pass(t, 5);
  live(turnedOn(15));
  await pass(t, 70);
  assert.deepEqual(commands, [{ code: 'switch_1', value: false }]);
  shutdown();
});

test('the standby time goes on over a restart', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 5_000_000 });
  const setting = { appliance: true, standbyOffMinutes: 10 };
  const first = applianceSetup(setting);
  first.sync(noCloud, first.log, [lamp()]);
  await pass(t, 1);
  first.live(turnedOn(20_000));
  await pass(t, 60);
  first.live(turnedOn(15));
  await pass(t, 300, 10);
  first.shutdown();

  const second = applianceSetup(setting, first.registered);
  const { cloud, commands } = obeyingCloud();
  second.target.cloud = cloud;
  const device = lamp();
  device.status = [{ code: 'switch_1', value: true }, { code: 'cur_power', value: 15 }];
  second.sync(cloud, second.log, [device]);
  second.target.links.set('lamp-id', { connected: true, stop: () => undefined });
  await pass(t, 590, 10);
  assert.equal(commands.length, 0);
  await pass(t, 20);
  assert.equal(commands.length, 1);
  second.shutdown();
});

test('the standby time starts anew after every run, and rising power stops the order at the last moment', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { target, sync, live, log, shutdown } = applianceSetup({ appliance: true, standbyOffMinutes: 10 });
  const { cloud, commands } = obeyingCloud();
  target.cloud = cloud;
  sync(cloud, log, [lamp()]);
  target.links.set('lamp-id', { connected: true, stop: () => undefined });
  await pass(t, 1);
  for (let run = 0; run < 2; run += 1) {
    live(turnedOn(20_000));
    await pass(t, 900, 10);
    live(turnedOn(15));
    await pass(t, 300 + 590, 10);
    assert.equal(commands.length, 0, `run ${run + 1}: not before ten minutes`);
    if (run === 0) {
      await pass(t, 5);
      live(turnedOn(20_000));
      await pass(t, 8);
      assert.equal(commands.length, 0, 'started again five seconds before the end');
    }
  }
  await pass(t, 80);
  assert.equal(commands.length, 1);
  shutdown();
});

test('after a run the log and the settings page tell its duration, energy and cost, also over a restart', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  rmSync(join(storage, RUN_FILE), { force: true });
  const local = { connected: true, stop: () => undefined };
  const first = applianceSetup(true, [], { energyPrice: 0.35 });
  first.sync(noCloud, first.log, [lamp()]);
  first.target.links.set('lamp-id', local);
  first.live(turnedOn(20_000));
  await pass(t, 1800, 30);
  first.shutdown();
  const stored = first.registered.map(item => ({ ...item, context: JSON.parse(JSON.stringify(item.context)) as Record<string, unknown> }));
  assert.equal(runOverview(join(storage, RUN_FILE), undefined).length, 0, 'the run is still going on');

  await pass(t, 60, 30);
  const [accessory] = first.registered;
  if (accessory) accessory.context = stored[0]?.context ?? {};
  const second = applianceSetup(true, first.registered, { energyPrice: 0.35 });
  const running = { ...lamp(), status: [{ code: 'switch_1', value: true }, { code: 'cur_power', value: 20_000 }] } as TuyaDevice;
  second.target.links.set('lamp-id', local);
  second.sync(noCloud, second.log, [running]);
  second.target.links.set('lamp-id', local);
  await pass(t, 1740, 30);
  second.live(turnedOn(5));
  await pass(t, 299);
  assert.equal(second.lines.some(line => line.includes('has finished')), false);
  await pass(t, 2);
  assert.equal(second.lines.find(line => line.includes('has finished')), 'lamp: the appliance has finished (less than 10.0 W). It ran for 1 h and used 2.00 kWh (0.70 EUR).');
  assert.deepEqual(runOverview(join(storage, RUN_FILE), undefined).map(item => [item.name, item.runs.map(run => run.text)]), [['lamp', ['1 h, 2.00 kWh']]]);
  second.shutdown();
});

interface OfflineSetup {
  target: {
    cloud: object; cloudLog: Log; known: Set<string>; handlers: Map<string, object>; localPending: Set<string>; waiting: Map<string, object>;
    links: Map<string, object>; states: Map<string, { online: boolean; status: { code: string; value: unknown }[] }>;
    startOffline: () => void; saveStart: () => void; beginLink: (device: TuyaDevice, ip: string, key: string) => void;
    applyLocal: (id: string, status: object[]) => void; localEnded: (id: string) => void;
    sync: (cloud: object, log: Log, devices: TuyaDevice[]) => void; start: () => Promise<string | undefined>;
    begin: () => void; readKeyFromCloud: (device: TuyaDevice) => void;
  };
  matter: { calls: string[]; state: unknown[] };
  opened: string[];
  lines: string[];
  log: Log;
  shutdown: () => void;
}

const secretSettings = { accessId: 'x', accessKey: 'x', username: 'x', password: 'x' };
const startData = (devices: TuyaDevice[], keys: [string, string][] = [['lamp-id', 'k3y-of-the-lamp!']]): StartData => ({ devices, dpIds: new Map([['lamp-id', new Map([['switch_1', 1], ['cur_power', 19]])]]), keys: new Map(keys) });
const openStarts = (): StartStore => new StartStore(join(storage, START_FILE), { ...secretSettings, bridge: '' }, () => undefined);

/** A platform with Matter outlets that starts while the Tuya Cloud does not answer. The links are only noted. */
function offlineSetup(config: object = { matter: true, localConnection: true }): OfflineSetup {
  const lines: string[] = [];
  const calls: string[] = [];
  const state: unknown[] = [];
  const opened: string[] = [];
  const write = (text: string, ...args: unknown[]): void => { lines.push(args.reduce<string>((line, arg) => line.replace(/%[sd]/, String(arg)), text)); };
  const log = { info: write, warn: write, error: write, debug: write } as unknown as Log;
  const listeners = new Map<string, () => void>();
  const matter = {
    deviceTypes: {},
    registerPlatformAccessories: (_a: string, _b: string, list: { displayName: string; clusters: { onOff: { onOff: boolean } } }[]) => { calls.push(...list.map(item => `add ${item.displayName} ${item.clusters.onOff.onOff ? 'on' : 'off'}`)); return Promise.resolve(); },
    unregisterPlatformAccessories: (_a: string, _b: string, list: { UUID: string }[]) => { calls.push(...list.map(item => `remove ${item.UUID}`)); return Promise.resolve(); },
    updateAccessoryState: (uuid: string, cluster: string, value: object) => { state.push([uuid, cluster, value]); return Promise.resolve(); },
  };
  const api = {
    matter,
    user: { storagePath: () => storage },
    hap: { Service: {}, Characteristic: {}, uuid: { generate: (seed: string) => seed } },
    on: (name: string, listener: () => void) => { listeners.set(name, listener); },
    unregisterPlatformAccessories: (_a: string, _b: string, list: { UUID: string }[]) => { calls.push(...list.map(item => `remove ${item.UUID}`)); },
  };
  const platform = new TuyaAutoPlatform(log as never, { platform: 'TuyaAuto', ...secretSettings, ...config }, api as never);
  platform.configureMatterAccessory({ UUID: 'matter:lamp-id:switch_1', context: { deviceId: 'lamp-id' } });
  platform.configureMatterAccessory({ UUID: 'matter:far-id:switch_1', context: { deviceId: 'far-id' } });
  platform.configureAccessory({ UUID: 'sensor-id', displayName: 'Sensor', context: { deviceId: 'sensor-id' }, services: [] } as never);
  const target = platform as unknown as OfflineSetup['target'];
  target.cloud = { get: () => Promise.resolve({ success: false, code: -1, msg: 'no network' }) };
  target.cloudLog = log;
  target.beginLink = (device, ip, key) => {
    opened.push(`${device.id} ${ip} ${key}`);
    target.localPending.delete(device.id);
    target.links.set(device.id, { connected: true, stop: () => undefined, moveTo: () => true });
  };
  return { target, matter: { calls, state }, opened, lines, log, shutdown: () => { listeners.get('shutdown')?.(); } };
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
};
const far = (): TuyaDevice => ({ ...lamp('far'), id: 'far-id' });
const withIp = { matter: true, devices: [{ id: 'lamp-id', localIp: '192.0.2.7' }] };

test('without the Tuya Cloud an outlet starts with its real state as soon as it answers itself, and nothing is removed', async () => {
  openStarts().write(startData([lamp(), far()]));
  const { target, matter, opened, lines, log, shutdown } = offlineSetup(withIp);
  target.startOffline();
  assert.deepEqual(opened, ['lamp-id 192.0.2.7 k3y-of-the-lamp!'], 'the key of the last start');
  assert.equal(lines.some(line => line.includes('k3y-of-the-lamp!')), false);
  assert.equal(lines.filter(line => line.startsWith('Starting without the Tuya Cloud: ')).length, 1);
  target.startOffline();
  assert.equal(opened.length, 1, 'only once');

  target.applyLocal('lamp-id', [{ code: 'cur_power', value: 50 }]);
  await settle();
  assert.equal(matter.calls.length, 0, 'the answer does not tell yet whether the outlet is on');
  target.applyLocal('lamp-id', [{ code: 'switch_1', value: true }]);
  target.applyLocal('lamp-id', [{ code: 'cur_power', value: 60 }]);
  await settle();
  assert.deepEqual(matter.calls, ['add lamp on'], 'never shown as off, and the outlet that does not answer is not touched');
  assert.deepEqual(matter.state.at(-1), ['matter:lamp-id:switch_1', 'electricalPowerMeasurement', { activePower: 6000 }], 'also what came while Matter registered it');

  target.links.set('lamp-id', { connected: false, stop: () => undefined });
  target.localEnded('lamp-id');
  assert.equal(target.states.get('lamp-id')?.online, false, 'without the Tuya Cloud nobody else can reach it');
  target.links.set('lamp-id', { connected: true, stop: () => undefined });
  target.applyLocal('lamp-id', [{ code: 'switch_1', value: true }, { code: 'cur_power', value: 60 }]);

  target.sync(target.cloud, log, [lamp(), far()]);
  await settle();
  assert.deepEqual([...matter.calls].sort(), ['add far off', 'add lamp on', 'remove sensor-id'], 'the rest follows when the Tuya Cloud answers');
  assert.equal(target.waiting.size, 0);
  shutdown();
});

test('fresh local values win when the Tuya Cloud answers later, and its other values are taken over', async () => {
  openStarts().write(startData([lamp()]));
  const { target, matter, log, shutdown } = offlineSetup(withIp);
  target.startOffline();
  target.applyLocal('lamp-id', [{ code: 'switch_1', value: true }, { code: 'cur_power', value: 60 }]);
  await settle();
  const homes = { '/v1.0/users//homes': [{ home_id: 1 }], '/v1.0/homes/1/devices': [{ id: 'lamp-id', name: 'New name', category: 'cz', online: false, status: [{ code: 'switch_1', value: false }, { code: 'cur_voltage', value: 2300 }] }] } as Record<string, unknown>;
  let logins = 0;
  const cloud = {
    uid: '',
    login: () => { logins += 1; return Promise.resolve({ success: true, result: {} }); },
    get: (path: string) => Promise.resolve(path.endsWith('/specifications') ? { success: true, result: { functions: [{ code: 'switch_1', type: 'Boolean', values: '{}' }], status: [{ code: 'switch_1', type: 'Boolean', values: '{}' }, { code: 'cur_power', type: 'Integer', values: '{"scale":1,"unit":"W"}' }, { code: 'cur_voltage', type: 'Integer', values: '{"scale":1,"unit":"V"}' }] } } : path in homes ? { success: true, result: homes[path] } : { success: false, code: 1, msg: 'no' }),
    post: () => Promise.resolve({ success: false, code: 1, msg: 'no' }),
  };
  target.cloud = cloud;
  target.cloudLog = log;
  assert.equal(await target.start(), undefined);
  await settle();
  assert.equal(logins, 1, 'the same access to the Tuya Cloud as before');
  const state = target.states.get('lamp-id');
  assert.equal(state?.online, true);
  assert.deepEqual(Object.fromEntries((state?.status ?? []).map(item => [item.code, item.value])), { switch_1: true, cur_power: 60, cur_voltage: 2300 });
  assert.equal(matter.calls.filter(call => call.startsWith('add')).length, 1, 'registered once');
  shutdown();
});

test('nothing is kept without a local connection, and a start without the Tuya Cloud needs data of an earlier one', () => {
  rmSync(join(storage, START_FILE), { force: true });
  const first = offlineSetup(withIp);
  first.target.startOffline();
  assert.deepEqual([first.opened.length, first.target.waiting.size], [0, 0]);
  first.shutdown();

  openStarts().write(startData([lamp()]));
  const withoutKey = offlineSetup(withIp);
  openStarts().write(startData([lamp()], []));
  withoutKey.target.startOffline();
  assert.equal(withoutKey.lines.some(line => line.startsWith('Starting without')), false, 'no device can start');
  withoutKey.shutdown();

  const cloudOnly = offlineSetup({ matter: true });
  cloudOnly.target.startOffline();
  assert.equal(cloudOnly.target.waiting.size, 0);
  cloudOnly.target.saveStart();
  assert.equal(openStarts().read(), undefined, 'what was kept before is removed');
  cloudOnly.shutdown();
});

test('what the next start needs is kept: a missing schema does not replace a known one, and removed devices disappear', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  openStarts().write(startData([lamp(), far()], [['lamp-id', 'k3y-of-the-lamp!'], ['far-id', 'k3y-of-far-away!']]));
  const { target, log, shutdown } = offlineSetup(withIp);
  target.readKeyFromCloud = () => undefined;
  target.sync(target.cloud, log, [lamp('lamp', 'code 1: later'), { ...lamp('third'), id: 'third-id' }]);
  t.mock.timers.tick(10_000);
  const kept = openStarts().read();
  assert.deepEqual(kept?.devices.map(device => [device.id, device.schema.length]), [['lamp-id', 4], ['third-id', 4]]);
  assert.deepEqual([...(kept?.keys.keys() ?? [])], ['lamp-id']);
  shutdown();
});

test('a Tuya Cloud that is slow to answer does not hold up the local connection', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  openStarts().write(startData([lamp()]));
  const { target, opened, log, shutdown } = offlineSetup(withIp);
  target.cloud = { login: () => new Promise(() => undefined) };
  target.cloudLog = log;
  target.begin();
  await pass(t, 9);
  assert.equal(opened.length, 0);
  await pass(t, 1);
  assert.equal(opened.length, 1);
  shutdown();
});

test('without an IP address in the settings the device is looked for with the key of the last start, and one without a key waits', () => {
  openStarts().write(startData([lamp(), far()]));
  const { target, shutdown } = offlineSetup();
  const searched: string[] = [];
  Object.assign(target, { findAndLink: (device: TuyaDevice, key: string) => { searched.push(`${device.id} ${key}`); } });
  target.startOffline();
  assert.deepEqual(searched, ['lamp-id k3y-of-the-lamp!']);
  assert.deepEqual([...target.localPending], ['lamp-id']);
  shutdown();
});

test('a device that got a new key meanwhile is connected with it as soon as the Tuya Cloud answers', async () => {
  openStarts().write(startData([lamp()]));
  const { target, opened, log, shutdown } = offlineSetup(withIp);
  target.startOffline();
  target.links.set('lamp-id', { connected: false, failedAttempts: 3, stop: () => undefined });
  target.cloud = { get: () => Promise.resolve({ success: true, result: { local_key: 'the-new-lamp-key' } }) };
  (target as unknown as { recheckKey: (id: string, log: Log) => void }).recheckKey('lamp-id', log);
  await settle();
  assert.deepEqual(opened, ['lamp-id 192.0.2.7 k3y-of-the-lamp!', 'lamp-id 192.0.2.7 the-new-lamp-key']);
  shutdown();
});

test('an appliance that should always run gets a sensor of its own, and the plugin never switches its outlet off', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { target, sync, live, registered, log, lines, shutdown } = applianceSetup({ alwaysOnMinutes: 180, appliance: true, standbyOffMinutes: 5, maxOnMinutes: 60, maxOnAction: 'off' });
  const { cloud, commands } = obeyingCloud();
  target.cloud = cloud;
  target.links.set('lamp-id', { connected: true, stop: () => undefined });
  sync(cloud, log, [lamp()]);
  target.links.set('lamp-id', { connected: true, stop: () => undefined });
  const [accessory] = registered;
  assert.deepEqual([...(accessory?.services.keys() ?? [])].filter(key => key.startsWith('Occupancy')), ['OccupancySensor:running', 'OccupancySensor:finished', 'OccupancySensor:stopped']);
  assert.equal(accessory?.services.get('OccupancySensor:stopped')?.get('ConfiguredName'), 'Stopped lamp');
  assert.equal(lines.filter(line => line.includes('are ignored')).length, 1);
  live(turnedOn(900));
  await pass(t, 600, 10);
  live(turnedOn(15));
  await pass(t, 179 * 60, 30);
  assert.deepEqual([sensor(accessory, 'stopped'), commands.length], [0, 0]);
  await pass(t, 60, 10);
  assert.deepEqual([sensor(accessory, 'stopped'), commands.length], [1, 0]);
  assert.equal(lines.at(-1), 'lamp: should always run, but has used less than 9.0 W for 180 minutes.');
  live(turnedOn(900));
  assert.equal(sensor(accessory, 'stopped'), 0);

  live({ deviceId: 'lamp-id', online: false });
  target.links.clear();
  live({ deviceId: 'lamp-id', online: false });
  await pass(t, 600, 10);
  assert.equal(sensor(accessory, 'stopped'), 1);
  assert.equal(accessory?.services.get('OccupancySensor:stopped')?.get('StatusActive'), true, 'the alarm is valid although the outlet cannot be reached');
  assert.equal(accessory?.services.get('OccupancySensor:running')?.get('StatusActive'), false);
  assert.match(lines.at(-1) ?? '', /cannot be reached for 10 minutes\. Is the power gone\?$/);
  shutdown();
});

test('an outlet without a power reading can still be watched for running all the time', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { sync, live, registered, log, lines, shutdown } = applianceSetup({ alwaysOnMinutes: 180 });
  const plain = { ...lamp(), status: [{ code: 'switch_1', value: true }] } as TuyaDevice;
  plain.schema = plain.schema.filter(item => item.code === 'switch_1');
  sync(noCloud, log, [plain]);
  const accessory = registered.find(item => item.UUID.startsWith('appliance:'));
  assert.equal(lines.some(line => line.includes('or if it uses less')), false);
  await pass(t, 24 * 3600, 600);
  assert.equal(sensor(accessory, 'stopped'), 0);
  live({ deviceId: 'lamp-id', status: [{ code: 'switch_1', value: false }] });
  await pass(t, 600, 10);
  assert.equal(sensor(accessory, 'stopped'), 1);
  shutdown();
});

test('an open alarm of an appliance that should always run survives a restart, also without the schema of the device', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const first = applianceSetup({ alwaysOnMinutes: 180 });
  first.sync(noCloud, first.log, [lamp()]);
  await pass(t, 600, 10);
  assert.equal(sensor(first.registered[0], 'stopped'), 1);
  first.shutdown();

  const waiting = applianceSetup({ alwaysOnMinutes: 180 }, first.registered);
  waiting.sync(noCloud, waiting.log, [lamp('lamp', 'code 1: later')]);
  assert.equal(waiting.unregistered.length, 0, 'the sensor keeps its place in the Home app');
  waiting.shutdown();

  const second = applianceSetup({ alwaysOnMinutes: 180 }, first.registered);
  second.sync(noCloud, second.log, [lamp()]);
  assert.equal(sensor(first.registered[0], 'stopped'), 1, 'at once, not after ten minutes');
  await pass(t, 1200, 10);
  assert.equal(second.lines.some(line => line.includes('but the outlet has been off')), false, 'not told a second time');
  second.live(turnedOn(900));
  assert.equal(sensor(first.registered[0], 'stopped'), 0);
  second.shutdown();
});

test('an outlet that should always run is only switched on again if that was chosen, and never without a time', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  for (const [setting, expected] of [[{ alwaysOnMinutes: 180 }, 0], [{ alwaysOnAction: 'on' }, 0], [{ alwaysOnMinutes: 180, alwaysOnAction: 'tell' }, 0], [{ alwaysOnMinutes: 180, alwaysOnAction: 'on' }, 1]] as const) {
    const { target, sync, live, registered, log, lines, shutdown } = applianceSetup(setting);
    const { cloud, commands } = obeyingCloud();
    target.cloud = cloud;
    sync(cloud, log, [{ ...lamp(), status: [{ code: 'switch_1', value: true }, { code: 'cur_power', value: 900 }] }]);
    await pass(t, 60);
    live({ deviceId: 'lamp-id', status: [{ code: 'switch_1', value: false }] });
    await pass(t, 59);
    assert.equal(commands.length, 0);
    await pass(t, 1);
    assert.deepEqual(commands, expected === 1 ? [{ code: 'switch_1', value: true }] : [], JSON.stringify(setting));
    if (expected === 1) {
      live(turnedOn(900));
      await pass(t, 15 * 60, 10);
      assert.equal(commands.length, 1);
      assert.equal(sensor(registered[0], 'stopped'), 0, 'no alarm, it was fixed in time');
      assert.equal(lines.some(line => line.includes('turned on (changed outside Matter)')), false);
      assert.equal(lines.filter(line => line.includes('switched on again by the plugin')).length, 1);
    }
    assert.equal(lines.filter(line => line.includes('is only switched on again if')).length, 'alwaysOnMinutes' in setting ? 0 : 1);
    shutdown();
  }
});

test('an outlet that was meant to stay off stays off over a restart of Homebridge', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const setting = { alwaysOnMinutes: 180, alwaysOnAction: 'on' };
  const { cloud, commands } = obeyingCloud();
  const first = applianceSetup(setting);
  first.target.cloud = cloud;
  first.sync(cloud, first.log, [lamp()]);
  await pass(t, 60);
  assert.equal(commands.length, 1, 'an outlet that is off at the start is switched on as well');
  first.live(turnedOn(900));
  first.live({ deviceId: 'lamp-id', status: [{ code: 'switch_1', value: false }] });
  first.shutdown();

  const second = applianceSetup(setting, first.registered);
  second.target.cloud = cloud;
  second.sync(cloud, second.log, [lamp()]);
  await pass(t, 3600, 10);
  assert.equal(commands.length, 1);
  second.shutdown();
});

test('the energy of every outlet that measures is counted if that is turned on, without an entry for it', async t => {
  for (const [energyTotals, expected] of [[false, 0], [true, 1]] as const) {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: new Date(2026, 11, 10, 8).getTime() });
    rmSync(join(storage, ENERGY_FILE), { force: true });
    const { target, sync, live, registered, log, shutdown } = applianceSetup({ name: 'another device' }, [], { energyTotals });
    const plain = { ...lamp('plain'), id: 'plain-id' };
    plain.schema = plain.schema.filter(item => item.code === 'switch_1');
    sync(noCloud, log, [lamp(), plain]);
    target.links.set('lamp-id', { connected: true, stop: () => undefined });
    live(turnedOn(1000));
    await pass(t, 3600, 60);
    live({ deviceId: 'lamp-id', status: [{ code: 'switch_1', value: false }] });
    await pass(t, 3600, 60);
    const saved = energyOverview(join(storage, ENERGY_FILE), undefined).devices;
    assert.equal(saved.length, expected);
    assert.equal(registered.length, 0, 'nothing changes in the Home app');
    live(turnedOn(1000));
    await pass(t, 600, 60);
    live({ deviceId: 'lamp-id', online: false });
    target.links.clear();
    live({ deviceId: 'lamp-id', online: false });
    await pass(t, 60, 60);
    shutdown();
    if (energyTotals) {
      const [first] = energyOverview(join(storage, ENERGY_FILE), undefined).devices;
      assert.equal(first?.name, 'lamp');
      assert.deepEqual(first?.lines, ['Today: 0.12 kWh', 'This month: 0.12 kWh'], 'also the last minutes before the shutdown');
    }
    t.mock.timers.reset();
  }
});

test('a change that arrives while Matter is registering an outlet is not lost', async () => {
  const { target, matter, log, shutdown } = offlineSetup();
  Object.assign(target, { readKeyFromCloud: () => undefined });
  target.sync(target.cloud, log, [lamp()]);
  (target as unknown as { applyLiveUpdate: (update: object) => void }).applyLiveUpdate(turnedOn(900));
  await settle();
  assert.equal(matter.calls.includes('add lamp off'), true);
  assert.deepEqual(matter.state.slice(-2), [['matter:lamp-id:switch_1', 'onOff', { onOff: true }], ['matter:lamp-id:switch_1', 'electricalPowerMeasurement', { activePower: 90_000, activeCurrent: null }]]);
  shutdown();
});

test('a rename in the Tuya app also reaches the sensors of a watched appliance', () => {
  const { target, saves, sync, live, registered, log, shutdown } = applianceSetup(true);
  sync(noCloud, log, [lamp()]);
  live({ deviceId: 'lamp-id', renamed: true, name: 'Reading lamp' });
  assert.equal(registered[0]?.services.get('OccupancySensor:finished')?.get('ConfiguredName'), 'Finished Reading lamp');
  // Without live updates, the new name comes with the regular status.
  (target as unknown as { applyCloudState: (id: string, state: object) => void }).applyCloudState('lamp-id', { online: true, status: [], name: 'Floor lamp' });
  assert.equal(registered[0]?.services.get('OccupancySensor:running')?.get('ConfiguredName'), 'Running Floor lamp');
  const before = saves();
  shutdown();
  assert.equal(saves(), before + 1, 'what was measured up to now is saved when Homebridge stops');
});

test('an appliance is watched only once, also if Matter could not register its outlet', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { target, sync, live, registered, log, lines, shutdown } = applianceSetup({ maxOnMinutes: 60, maxOnAction: 'off' });
  const { cloud, commands } = obeyingCloud();
  target.cloud = cloud;
  const bridge = (target as unknown as { matter: { matter: { registerPlatformAccessories: () => Promise<void> } } }).matter.matter;
  const works = bridge.registerPlatformAccessories;
  bridge.registerPlatformAccessories = () => Promise.reject(new Error('busy'));
  sync(cloud, log, [lamp()]);
  await pass(t, 1);
  bridge.registerPlatformAccessories = works;
  live(turnedOn(900));
  await pass(t, 60);
  sync(cloud, log, [{ ...lamp(), status: [{ code: 'switch_1', value: true }, { code: 'cur_power', value: 900 }] } as TuyaDevice]);
  await pass(t, 3600, 60);
  await pass(t, 30);
  assert.equal(registered.length, 1);
  assert.equal(commands.length, 1, 'one watch, one command');
  assert.equal(lines.filter(line => line.includes('on for more than')).length, 1);
  shutdown();
});

test('an outlet that was left on stays reported over a restart, without going off in between', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const first = applianceSetup({ maxOnMinutes: 60 });
  first.sync(noCloud, first.log, [lamp()]);
  await pass(t, 1);
  first.live(turnedOn(900));
  await pass(t, 3700, 60);
  const [accessory] = first.registered;
  assert.equal(sensor(accessory, 'leftOn'), 1);
  first.shutdown();

  const seen: unknown[] = [];
  const values = accessory?.services.get('OccupancySensor:leftOn');
  const set = values?.set.bind(values);
  if (values && set) values.set = (key, value) => { if (key === 'OccupancyDetected') seen.push(value); return set(key, value); };
  const second = applianceSetup({ maxOnMinutes: 60 }, first.registered);
  second.sync(noCloud, second.log, [{ ...lamp(), status: [{ code: 'switch_1', value: true }, { code: 'cur_power', value: 900 }] } as TuyaDevice]);
  await pass(t, 60);
  assert.equal(seen.length > 0 && seen.every(value => value === 1), true);
  second.live({ deviceId: 'lamp-id', status: [{ code: 'switch_1', value: false }] });
  assert.equal(sensor(accessory, 'leftOn'), 0);
  second.shutdown();
});

test('what a device said itself before the Tuya Cloud answered is not replaced by an older value from there', async () => {
  // The first answer lacks the switch, so the outlet is not active yet when the Tuya Cloud answers.
  openStarts().write(startData([lamp()]));
  const { target, log, shutdown } = offlineSetup(withIp);
  target.startOffline();
  target.applyLocal('lamp-id', [{ code: 'cur_power', value: 60 }]);
  const homes = { '/v1.0/users//homes': [{ home_id: 1 }], '/v1.0/homes/1/devices': [{ id: 'lamp-id', name: 'lamp', category: 'cz', online: true, status: [{ code: 'switch_1', value: true }, { code: 'cur_power', value: 5 }] }] } as Record<string, unknown>;
  target.cloud = {
    uid: '',
    login: () => Promise.resolve({ success: true, result: {} }),
    get: (path: string) => Promise.resolve(path.endsWith('/specifications') ? { success: true, result: { functions: [{ code: 'switch_1', type: 'Boolean', values: '{}' }], status: [{ code: 'switch_1', type: 'Boolean', values: '{}' }, { code: 'cur_power', type: 'Integer', values: '{"scale":1,"unit":"W"}' }] } } : path in homes ? { success: true, result: homes[path] } : { success: false, code: 1, msg: 'no' }),
    post: () => Promise.resolve({ success: false, code: 1, msg: 'no' }),
  };
  target.cloudLog = log;
  await target.start();
  await settle();
  assert.equal(target.states.get('lamp-id')?.status.find(item => item.code === 'cur_power')?.value, 60);
  shutdown();
});

test('the sensors get their names in the chosen language, and a name from the Home app stays', () => {
  const first = applianceSetup({ appliance: true, maxOnMinutes: 60, alwaysOnMinutes: 60 });
  first.sync(noCloud, first.log, [lamp()]);
  const values = first.registered[0]?.services;
  const name = (id: string): unknown => values?.get(`OccupancySensor:${id}`)?.get('ConfiguredName');
  assert.deepEqual(['running', 'finished', 'stopped'].map(name), ['Running lamp', 'Finished lamp', 'Stopped lamp']);
  first.shutdown();
  // As the first beta named it, and one that the user has renamed.
  for (const key of ['Name', 'ConfiguredName']) values?.get('OccupancySensor:running')?.set(key, 'lamp running');
  values?.get('OccupancySensor:finished')?.set('ConfiguredName', 'Wäsche');

  const second = applianceSetup({ appliance: true, alwaysOnMinutes: 60 }, first.registered, { sensorLanguage: 'de' });
  second.sync(noCloud, second.log, [lamp()]);
  assert.deepEqual(['running', 'finished', 'stopped'].map(name), ['Läuft lamp', 'Wäsche', 'Steht lamp']);
  second.live({ deviceId: 'lamp-id', renamed: true, name: 'Lampe' });
  assert.deepEqual(['running', 'finished', 'stopped'].map(name), ['Läuft Lampe', 'Wäsche', 'Steht Lampe']);
  second.shutdown();
});
