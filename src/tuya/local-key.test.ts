import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usableKey } from './local-key.js';

test('a key with 16 characters is used', () => {
  assert.equal(usableKey(' abcdefghij012345 '), 'abcdefghij012345');
});

test('a masked key is not used', () => {
  assert.equal(usableKey('9bf919751d59****'), undefined);
});

test('a missing or short key is not used', () => {
  assert.equal(usableKey(undefined), undefined);
  assert.equal(usableKey(''), undefined);
  assert.equal(usableKey('short'), undefined);
});
