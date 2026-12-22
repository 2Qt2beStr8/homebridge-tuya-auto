import assert from 'node:assert/strict';
import test from 'node:test';
import type { TuyaApi } from './api.js';
import { TuyaCloudError, fetchDeviceStatus } from './devices.js';

function stub(answer: unknown, paths: string[] = []): TuyaApi {
  return {
    get: (path: string) => {
      paths.push(path);
      return Promise.resolve(answer);
    },
  } as unknown as TuyaApi;
}

void test('fetchDeviceStatus returns the list that Tuya sends', async () => {
  const status = [{ code: 'switch_1', value: false }];
  assert.deepEqual(await fetchDeviceStatus(stub({ success: true, result: status }), 'pump'), status);
});

void test('fetchDeviceStatus throws if Tuya refuses and keeps the code', async () => {
  await assert.rejects(
    fetchDeviceStatus(stub({ success: false, code: 2009, msg: 'device is offline' }), 'pump'),
    (error: unknown) => error instanceof TuyaCloudError && error.code === 2009 && error.message.includes('device is offline'),
  );
});

void test('fetchDeviceStatus throws if the answer is not a list, and for a network error', async () => {
  for (const result of [null, {}, 'off']) {
    await assert.rejects(fetchDeviceStatus(stub({ success: true, result }), 'pump'), TuyaCloudError);
  }
  await assert.rejects(
    fetchDeviceStatus(stub({ success: false, code: -1, msg: 'Network error: timeout' }), 'pump'),
    (error: unknown) => error instanceof TuyaCloudError && error.code === -1,
  );
});

void test('fetchDeviceStatus asks for the status of the encoded device ID', async () => {
  const paths: string[] = [];
  await fetchDeviceStatus(stub({ success: true, result: [] }, paths), 'a/b c');
  assert.deepEqual(paths, ['/v1.0/devices/a%2Fb%20c/status']);
});
