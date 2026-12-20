import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renamedLabel } from './naming.js';

test('renames a service label that equals the old device name', () => {
  assert.equal(renamedLabel('Lamp', 'Lamp', 'Desk lamp'), 'Desk lamp');
});

test('keeps the suffix of multi-gang and battery labels', () => {
  assert.equal(renamedLabel('Switch 2', 'Switch', 'Hall'), 'Hall 2');
  assert.equal(renamedLabel('Sensor Battery', 'Sensor', 'Bath'), 'Bath Battery');
});

test('leaves unrelated labels and empty old names alone', () => {
  assert.equal(renamedLabel('Other', 'Lamp', 'Desk lamp'), 'Other');
  assert.equal(renamedLabel('Lamp', '', 'Desk lamp'), 'Lamp');
});
