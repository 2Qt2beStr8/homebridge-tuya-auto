import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LeftOnWatch, minutesSetting } from './left-on.js';
import type { LeftOnMemory } from './left-on.js';

const HOUR = 3_600_000;

test('an outlet is reported once when it was on for too long, and again after the next time', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  let told = 0;
  const memory: LeftOnMemory = { onSince: undefined };
  const watch = new LeftOnWatch(3 * HOUR, memory, () => undefined, () => { told += 1; });
  watch.update(false);
  t.mock.timers.tick(5 * HOUR);
  assert.equal(told, 0);
  watch.update(true);
  t.mock.timers.tick(HOUR);
  watch.update(true);
  t.mock.timers.tick(2 * HOUR - 1);
  assert.equal(told, 0, 'the time counts from switching on, not from the last report');
  t.mock.timers.tick(1);
  assert.deepEqual([told, watch.tooLong], [1, true]);
  watch.update(true);
  t.mock.timers.tick(5 * HOUR);
  assert.equal(told, 1);
  watch.update(false);
  assert.deepEqual([watch.tooLong, memory.onSince], [false, undefined]);
  watch.update(true);
  t.mock.timers.tick(3 * HOUR);
  assert.equal(told, 2);
});

test('the time goes on over a restart and while the outlet is offline', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10 * HOUR });
  let told = 0;
  const watch = new LeftOnWatch(3 * HOUR, { onSince: 8 * HOUR }, () => undefined, () => { told += 1; });
  watch.update(true);
  t.mock.timers.tick(HOUR / 2);
  watch.update(undefined);
  t.mock.timers.tick(5 * HOUR);
  assert.equal(told, 0, 'nothing is reported while the state is not known');
  watch.update(true);
  t.mock.timers.tick(0);
  assert.equal(told, 1);
});

test('a time in the future, as after a wrong clock, starts again', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: HOUR });
  const memory: LeftOnMemory = { onSince: 900 * HOUR };
  new LeftOnWatch(HOUR, memory, () => undefined, () => undefined).update(true);
  assert.equal(memory.onSince, HOUR);
});

test('only sensible minutes are accepted', () => {
  assert.deepEqual([undefined, null, '5', 0, -1, Number.NaN, 0.5, 180, 99_999].map(minutesSetting), [undefined, undefined, undefined, undefined, undefined, undefined, 0.5, 180, 1440]);
});
