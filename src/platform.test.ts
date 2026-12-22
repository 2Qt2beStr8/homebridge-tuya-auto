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
