import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Log, TuyaApi } from './tuya/api.js';
import { TuyaAutoPlatform, describeWithHint } from './platform.js';
import { TuyaCloudError, fetchDevices } from './tuya/devices.js';
import type { TuyaDevice } from './tuya/types.js';
import { ReportLog } from './local-report.js';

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
    handlers: new Map([['device', { update: () => { updates += 1; } }]]),
    matter: { get: () => undefined },
    links: new Map(),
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
    localLatest: new Map(),
    states: new Map([['device', { online: false, status: [] }]]),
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
    handlers: new Map([['device', { update: (state: typeof previous) => { updates.push(state); } }]]),
    matter: { get: () => ({ update: async (state: typeof previous) => { matterUpdates.push(state); } }) },
    links: new Map(),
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
    handlers: new Map([['sensor', { update: () => undefined }]]),
    matter: { get: () => undefined },
    links: new Map(),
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
    handlers: new Map(),
    matter: { get: () => undefined },
    cloudKeys: new Map([['device', { device: { id: 'device', name: 'Device' }, ip: undefined, key: 'old-key-12345678', checkedAt: 0 }]]),
    links: new Map([['device', { failedAttempts: 3, connected: false, stop: () => { stopped.push('device'); } }]]),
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
    stopped: false, log, known: new Set(['d']), cloudKeys: new Map(), links: new Map([['d', link]]), localLatest: new Map(), cloudOnline: new Map([['d', true]]),
    localReports: { record: () => undefined }, matter: { get: () => undefined },
    states: new Map([['d', { online: true, status: [{ code: 'switch_1', value: false }] }]]),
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
