import assert from 'node:assert/strict';
import { test } from 'node:test';
import { safePath } from './api.js';

test('masks user, home and device IDs in logged paths', () => {
  assert.equal(safePath('/v1.0/users/abc123/homes'), '/v1.0/users/***/homes');
  assert.equal(safePath('/v1.0/homes/42/devices'), '/v1.0/homes/***/devices');
  assert.equal(safePath('/v1.0/devices/bf1234/specifications'), '/v1.0/devices/***/specifications');
});

test('masks the refresh token path', () => {
  assert.equal(safePath('/v1.0/token/secret'), '/v1.0/token/***');
});


import type { Log } from './api.js';
import { TuyaApi } from './api.js';

function failingApi(calls: { count: number }): TuyaApi {
  const log = { info() {}, warn() {}, error() {}, debug() {} } as unknown as Log;
  return new TuyaApi(
    { endpoint: 'https://openapi.tuyaeu.com', accessId: 'test-id', accessKey: 'test-secret' },
    log,
    async () => {
      calls.count += 1;
      throw new Error('simulated network failure');
    },
  );
}

test('device command POST requests are not retried after a network error', async () => {
  const calls = { count: 0 };
  const api = failingApi(calls);
  const result = await api.post('/v1.0/devices/device/commands', { commands: [{ code: 'switch', value: true }] });
  assert.equal(result.success, false);
  assert.equal(calls.count, 1);
});

test('GET requests retain transient network retries', async () => {
  const calls = { count: 0 };
  const api = failingApi(calls);
  const result = await api.get('/v1.0/devices');
  assert.equal(result.success, false);
  assert.equal(calls.count, 3);
});

test('read-only POST requests can explicitly opt into transient network retries', async () => {
  const calls = { count: 0 };
  const api = failingApi(calls);
  const result = await api.post('/v1.0/mqtt/access-config', {}, true);
  assert.equal(result.success, false);
  assert.equal(calls.count, 3);
});
