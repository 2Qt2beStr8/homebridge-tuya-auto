import assert from 'node:assert/strict';
import test from 'node:test';
import { MODEL_RETRY_MS, shouldReadModel } from './model-cache.js';

void test('a model that was never read is read', () => {
  assert.equal(shouldReadModel(false, undefined, 1000), true);
});

void test('a model that was read is kept', () => {
  assert.equal(shouldReadModel(true, undefined, 1000), false);
  assert.equal(shouldReadModel(true, 500, 1000 + MODEL_RETRY_MS * 5), false);
});

void test('a failed read is tried again after the waiting time', () => {
  assert.equal(shouldReadModel(false, 1000, 1000 + MODEL_RETRY_MS - 1), false);
  assert.equal(shouldReadModel(false, 1000, 1000 + MODEL_RETRY_MS), true);
});
