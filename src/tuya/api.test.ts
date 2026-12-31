import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { Log } from './api.js';
import { safePath, TuyaApi } from './api.js';

test('masks user, home and device IDs in logged paths', () => {
  assert.equal(safePath('/v1.0/users/abc123/homes'), '/v1.0/users/***/homes');
  assert.equal(safePath('/v1.0/homes/42/devices'), '/v1.0/homes/***/devices');
  assert.equal(safePath('/v1.0/devices/bf1234/specifications'), '/v1.0/devices/***/specifications');
});

test('masks the refresh token path', () => {
  assert.equal(safePath('/v1.0/token/secret'), '/v1.0/token/***');
});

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


test('rejects successful login responses without a complete token', async () => {
  const log = { info() {}, warn() {}, error() {}, debug() {} } as unknown as Log;
  const api = new TuyaApi(
    { endpoint: 'https://openapi.tuyaeu.com', accessId: 'test-id', accessKey: 'test-secret' },
    log,
    async () => new Response(JSON.stringify({
      success: true,
      result: { access_token: 'access', refresh_token: '', uid: 'user', expire_time: 7200 },
    }), { status: 200 }),
  );

  const result = await api.login({
    countryCode: 49,
    username: 'user',
    password: 'password',
    appSchema: 'smartlife',
  });

  assert.equal(result.success, false);
  assert.equal(result.code, -1);
  assert.equal(api.uid, '');
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test('a redirect is not followed, so no token or login data reaches another host', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    let reached = 0;
    let asked = 0;
    const other = createServer((_request, response) => {
      reached += 1;
      response.end(JSON.stringify({ success: true, result: {} }));
    });
    const target = await listen(other);
    const first = createServer((_request, response) => {
      asked += 1;
      response.writeHead(status, { location: `${target}/elsewhere` });
      response.end();
    });
    const origin = await listen(first);
    const log = { info() {}, warn() {}, error() {}, debug() {} } as unknown as Log;
    // The real fetch, only sent to the local server instead of the Tuya host.
    const api = new TuyaApi(
      { endpoint: 'https://openapi.tuyaeu.com', accessId: 'test-id', accessKey: 'test-secret' },
      log,
      (input, init) => fetch(new URL(new URL(String(input)).pathname, origin), init),
    );
    try {
      const result = await api.post('/v1.0/test', { secret: 'value' }, true);
      assert.equal(result.success, false);
      assert.equal(result.code, status);
      assert.equal(asked, 1);
      assert.equal(reached, 0);
    } finally {
      first.close();
      other.close();
    }
  }
});
