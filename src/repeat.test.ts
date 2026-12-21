import assert from 'node:assert/strict';
import test from 'node:test';
import { REPEAT_MS, isRepeatedCommand } from './repeat.js';

void test('a command without a command before is carried out', () => {
  assert.equal(isRepeatedCommand(undefined, true, 1000), false);
});

void test('the same direction within a few seconds is a repeat', () => {
  assert.equal(isRepeatedCommand({ on: true, at: 1000 }, true, 1000), true);
  assert.equal(isRepeatedCommand({ on: true, at: 1000 }, true, 1000 + REPEAT_MS - 1), true);
  assert.equal(isRepeatedCommand({ on: false, at: 1000 }, false, 2000), true);
});

void test('the same direction after the waiting time is carried out', () => {
  assert.equal(isRepeatedCommand({ on: true, at: 1000 }, true, 1000 + REPEAT_MS), false);
  assert.equal(isRepeatedCommand({ on: true, at: 1000 }, true, 1000 + REPEAT_MS * 10), false);
});

void test('the other direction is always carried out', () => {
  assert.equal(isRepeatedCommand({ on: true, at: 1000 }, false, 1000), false);
  assert.equal(isRepeatedCommand({ on: false, at: 1000 }, true, 1500), false);
});

void test('a time before the last command is not a repeat', () => {
  assert.equal(isRepeatedCommand({ on: true, at: 5000 }, true, 1000), false);
});
