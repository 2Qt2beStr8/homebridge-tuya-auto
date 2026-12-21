import assert from 'node:assert/strict';
import test from 'node:test';
import { describeEnd } from './local.js';

void test('describeEnd names a connection that was never established', () => {
  assert.equal(describeEnd(undefined, 0, 0), 'no connection was established');
});

void test('describeEnd shows the time and the bytes of a connection that ended', () => {
  assert.equal(describeEnd(12, 40, 0), 'the connection ended 12 ms after it was established, 40 bytes sent, 0 bytes received');
});
