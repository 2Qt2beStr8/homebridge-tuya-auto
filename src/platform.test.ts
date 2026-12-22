import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Log, TuyaApi } from './tuya/api.js';
import { TuyaAutoPlatform } from './platform.js';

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
    cloudKeys: new Map([['device', { ip: '127.0.0.1', key: 'old-key-12345678', checkedAt: 0 }]]),
    links: new Map([['device', link]]),
    localLatest: new Map(),
    localPending: new Set(),
    log,
    connectLocal: () => { connections += 1; },
  });

  const target = platform as unknown as {
    stopped: boolean;
    recheckKey: (device: { id: string; name: string }, logger: Log) => void;
  };
  target.recheckKey({ id: 'device', name: 'Device' }, log);
  target.stopped = true;
  resolve({ success: true, result: { local_key: 'new-key-12345678' } });
  await new Promise<void>(done => setImmediate(done));

  assert.equal(stops, 0);
  assert.equal(connections, 0);
});
