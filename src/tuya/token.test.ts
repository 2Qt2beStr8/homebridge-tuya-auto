import assert from 'node:assert/strict';
import test from 'node:test';
import { isTokenError } from './api.js';

void test('isTokenError detects rejected tokens', () => {
  assert.equal(isTokenError({ success: false, code: 1010, msg: 'token invalid' }), true);
  assert.equal(isTokenError({ success: false, code: 1, msg: 'Token expired' }), true);
  assert.equal(isTokenError({ success: false, code: 2406, msg: 'wrong data center' }), false);
});
