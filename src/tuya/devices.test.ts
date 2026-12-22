import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSchema, fetchDeviceStatus, fetchDevices, fetchStatuses } from './devices.js';
import type { TuyaApi } from './api.js';

test('schema merges status and functions into one entry per code', () => {
  const schema = buildSchema({
    status: [
      { code: 'switch_1', type: 'Boolean', values: '{}' },
      { code: 'cur_power', type: 'Integer', values: '{"unit":"W","min":0,"max":50000,"scale":1,"step":1}' },
    ],
    functions: [{ code: 'switch_1', type: 'Boolean', values: '{}' }],
  });
  assert.deepEqual(schema.map(s => [s.code, s.mode]), [['cur_power', 'ro'], ['switch_1', 'rw']]);
  assert.equal(schema[0]?.property['scale'], 1);
});

test('write-only codes are kept', () => {
  const schema = buildSchema({ functions: [{ code: 'switch_led', type: 'Boolean', values: '{}' }] });
  assert.deepEqual(schema.map(s => [s.code, s.mode]), [['switch_led', 'wo']]);
});

test('invalid values JSON becomes an empty property object', () => {
  const schema = buildSchema({ status: [{ code: 'x', type: 'String', values: 'not json' }] });
  assert.deepEqual(schema[0]?.property, {});
});


test('malformed schema collections and entries are ignored safely', () => {
  assert.deepEqual(buildSchema({ status: 'not an array' } as unknown as Parameters<typeof buildSchema>[0]), []);
  assert.deepEqual(
    buildSchema({
      status: [null, { code: 'missing-type' }, { code: 'switch', type: 'Boolean', values: '{}' }],
      functions: {},
    } as unknown as Parameters<typeof buildSchema>[0]).map(entry => entry.code),
    ['switch'],
  );
  assert.deepEqual(buildSchema(null as unknown as Parameters<typeof buildSchema>[0]), []);
});


test('status refresh falls back to the device status endpoint when the home list has no status', async () => {
  const calls: string[] = [];
  const api = {
    uid: 'user',
    get: async (path: string) => {
      calls.push(path);
      if (path === '/v1.0/homes/home/devices') {
        return { success: true, result: [{ id: 'device', name: 'Device', category: 'cz', online: true, product_id: 'p', product_name: 'P', owner_id: 'o', status: [] }] };
      }
      if (path === '/v1.0/devices/device/status') {
        return { success: true, result: [{ code: 'switch_1', value: true }] };
      }
      return { success: false, code: -1, msg: 'unexpected request' };
    },
  } as unknown as TuyaApi;

  const states = await fetchStatuses(api, ['home']);
  assert.deepEqual(states.get('device')?.status, [{ code: 'switch_1', value: true }]);
  assert.ok(calls.includes('/v1.0/devices/device/status'));
});


test('device status responses ignore malformed and non-finite entries', async () => {
  const api = {
    get: async () => ({
      success: true,
      result: [
        null,
        { code: '', value: true },
        { code: 'cur_power', value: Number.POSITIVE_INFINITY },
        { code: 'switch_1', value: true },
      ],
    }),
  } as unknown as TuyaApi;
  const status = await fetchDeviceStatus(api, 'device');
  assert.deepEqual(status, [{ code: 'switch_1', value: true }]);
});


test('throttles missing-status fallbacks and preserves the latest known state', async () => {
  let statusReads = 0;
  const api = {
    get: async (path: string) => {
      if (path === '/v1.0/homes/home/devices') {
        return { success: true, result: [{ id: 'device', name: 'Device', category: 'cz', online: true, product_id: 'p', product_name: 'P', owner_id: 'o', status: [] }] };
      }
      if (path === '/v1.0/devices/device/status') {
        statusReads += 1;
        return { success: true, result: [{ code: 'switch_1', value: statusReads === 1 }] };
      }
      return { success: false, code: -1, msg: 'unexpected request' };
    },
  } as unknown as TuyaApi;

  const first = await fetchStatuses(api, ['home'], undefined, 1_000);
  assert.equal(first.get('device')?.status[0]?.value, true);
  assert.equal(statusReads, 1);

  const latest = new Map([['device', {
    online: true,
    status: [{ code: 'switch_1', value: false }],
  }]]);
  const throttled = await fetchStatuses(api, ['home'], latest, 121_000);
  assert.equal(statusReads, 1);
  assert.equal(throttled.get('device')?.status[0]?.value, false);

  const refreshed = await fetchStatuses(api, ['home'], latest, 601_000);
  assert.equal(statusReads, 2);
  assert.equal(refreshed.get('device')?.status[0]?.value, false);
});


test('keeps valid schema entries when Tuya omits optional values metadata', () => {
  const schema = buildSchema({
    status: [{ code: 'switch_1', type: 'Boolean' }],
    functions: [{ code: 'switch_1', type: 'Boolean' }],
  } as unknown as Parameters<typeof buildSchema>[0]);
  assert.equal(schema.length, 1);
  assert.equal(schema[0]?.code, 'switch_1');
  assert.equal(schema[0]?.mode, 'rw');
  assert.deepEqual(schema[0]?.property, {});
});


test('ignores malformed home and device entries while preserving valid devices', async () => {
  const api = {
    uid: 'user',
    get: async (path: string) => {
      if (path === '/v1.0/users/user/homes') {
        return { success: true, result: [{ home_id: 1 }, null, { home_id: {} }, { home_id: '1' }] };
      }
      if (path === '/v1.0/homes/1/devices') {
        return {
          success: true,
          result: [
            null,
            { id: 42, name: 'Invalid ID' },
            {
              id: 'device-1',
              name: '',
              category: 42,
              online: 'yes',
              product_id: null,
              product_name: 5,
              owner_id: {},
              status: [null, { code: 'switch_1', value: true }, { code: '', value: false }],
            },
          ],
        };
      }
      if (path === '/v1.0/devices/device-1/specifications') {
        return { success: true, result: { status: [{ code: 'switch_1', type: 'Boolean', values: '{}' }] } };
      }
      return { success: false, code: -1, msg: 'unexpected request' };
    },
  } as unknown as TuyaApi;
  const log = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as unknown as import('./api.js').Log;

  const result = await fetchDevices(api, log);

  assert.deepEqual(result.homeIds, ['1']);
  assert.equal(result.devices.length, 1);
  assert.equal(result.devices[0]?.id, 'device-1');
  assert.equal(result.devices[0]?.name, 'device-1');
  assert.equal(result.devices[0]?.category, '');
  assert.equal(result.devices[0]?.online, false);
  assert.deepEqual(result.devices[0]?.status, [{ code: 'switch_1', value: true }]);
});
