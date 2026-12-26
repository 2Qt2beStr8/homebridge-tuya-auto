import assert from 'node:assert/strict';
import test from 'node:test';
import { TuyaApi, isTokenError } from './api.js';
import type { Log } from './api.js';

void test('isTokenError detects rejected tokens', () => {
  assert.equal(isTokenError({ success: false, code: 1010, msg: 'token invalid' }), true);
  assert.equal(isTokenError({ success: false, code: 1, msg: 'Token expired' }), true);
  assert.equal(isTokenError({ success: false, code: 2406, msg: 'wrong data center' }), false);
});

void test('a failed token renewal and a rejected token share one login', async () => {
  const log = { info() {}, warn() {}, error() {}, debug() {} } as unknown as Log;
  let logins = 0;
  const fetchClient = (async (url: URL) => {
    await new Promise(done => setImmediate(done));
    if (url.pathname.endsWith('/authorized-login')) {
      logins += 1;
      return new Response(JSON.stringify({ success: true, result: { access_token: `a${logins}`, refresh_token: 'r', uid: 'u', expire_time: 7200 } }));
    }
    return new Response(JSON.stringify({ success: false, code: 1010, msg: 'token invalid' }));
  }) as unknown as typeof fetch;
  const api = new TuyaApi({ endpoint: 'https://openapi.tuyaeu.com', accessId: 'id', accessKey: 'key' }, log, fetchClient);
  await api.login({ countryCode: 49, username: 'u', password: 'p', appSchema: 'smartlife' });
  const inner = api as unknown as { refresh: () => Promise<void>; relogin: () => Promise<boolean>; relogging: unknown };
  const refreshing = inner.refresh();
  for (let i = 0; i < 20 && inner.relogging === undefined; i += 1) {
    await new Promise(done => setImmediate(done));
  }
  await Promise.all([refreshing, inner.relogin()]);
  assert.equal(logins, 2, 'the first login and one shared login');
});
