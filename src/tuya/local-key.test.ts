import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEY_RECHECK_FAILURES, KEY_RECHECK_MS, fetchLocalKey, shouldRecheckKey, usableKey } from './local-key.js';
import type { TuyaApi } from './api.js';

test('a key with 16 characters is used', () => {
  assert.equal(usableKey(' abcdefghij012345 '), 'abcdefghij012345');
});

test('a masked key is not used', () => {
  assert.equal(usableKey('9bf919751d59****'), undefined);
});

test('a key with a star inside is used', () => {
  assert.equal(usableKey('ab*defghij012345'), 'ab*defghij012345');
  assert.equal(usableKey('*bcdefghij01234*'), '*bcdefghij01234*');
});

test('a missing or short key is not used', () => {
  assert.equal(usableKey(undefined), undefined);
  assert.equal(usableKey(''), undefined);
  assert.equal(usableKey('short'), undefined);
});

test('the key is read again only when the connection keeps failing', () => {
  assert.equal(shouldRecheckKey(KEY_RECHECK_FAILURES, false, 0, KEY_RECHECK_MS), true);
  assert.equal(shouldRecheckKey(KEY_RECHECK_FAILURES - 1, false, 0, KEY_RECHECK_MS), false);
  assert.equal(shouldRecheckKey(KEY_RECHECK_FAILURES + 5, true, 0, KEY_RECHECK_MS), false);
});

test('the key is not read again too soon', () => {
  assert.equal(shouldRecheckKey(KEY_RECHECK_FAILURES, false, 1000, 1000 + KEY_RECHECK_MS - 1), false);
});

test('a failed Tuya request is retried rather than treated as a missing key', async () => {
  const api = {
    get: async () => ({ success: false as const, code: 500, msg: 'temporary error' }),
  } as unknown as TuyaApi;
  await assert.rejects(fetchLocalKey(api, 'device-1'), /Tuya Cloud request failed \(code 500\)/);
});

test('a successful response without a usable key remains a missing key', async () => {
  const api = {
    get: async () => ({ success: true as const, result: {} }),
  } as unknown as TuyaApi;
  assert.equal(await fetchLocalKey(api, 'device-1'), undefined);
});
