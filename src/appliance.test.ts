import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { APPLIANCE_SILENT_MS, ApplianceWatch, finishMinutes, learnedLimit, readMemory } from './appliance.js';
import type { ApplianceMemory } from './appliance.js';

function setup(t: TestContext, memory: ApplianceMemory = { running: false, peak: 0 }, watts?: number): { watch: ApplianceWatch; events: string[]; wait: (seconds: number) => void } {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const events: string[] = [];
  const watch = new ApplianceWatch({ watts, finishMs: 300_000 }, memory, event => { events.push(event); });
  return { watch, events, wait: seconds => { t.mock.timers.tick(seconds * 1000); } };
}

test('the limit is a fifth of the highest power, at least 1 and at most 10 watts', () => {
  assert.deepEqual([0, 3.2, 30, 2000].map(learnedLimit), [1, 1, 6, 10]);
});

test('a lamp with 3 watts is recognised, and switching the outlet off ends it at once', t => {
  const { watch, events, wait } = setup(t);
  watch.update(0, true);
  watch.update(3.1);
  wait(9);
  assert.equal(watch.running, false, 'not before 10 seconds');
  watch.update(3.3);
  wait(1);
  assert.deepEqual(events, ['started']);
  watch.update(3.3, true);
  assert.deepEqual(events, ['started', 'finished'], 'the last reading of an outlet that is off does not count');
});

test('a washing machine with breaks finishes once, five minutes after the last work', t => {
  const { watch, events, wait } = setup(t);
  watch.update(0.6);
  wait(60);
  for (const [watts, seconds] of [[45, 30], [2050, 900], [3, 60], [180, 20], [2, 240], [150, 20], [4, 200], [420, 300]] as const) {
    watch.update(watts);
    wait(seconds);
  }
  assert.deepEqual(events.filter(event => event !== 'learned'), ['started']);
  watch.update(1.8);
  wait(299);
  assert.equal(watch.running, true);
  wait(1);
  assert.equal(watch.running, false, 'the display that stays lit does not count as running');
  wait(3600);
  assert.deepEqual(events.filter(event => event !== 'learned'), ['started', 'finished']);
});

test('a short peak neither starts an appliance nor raises the limit', t => {
  const { watch, events, wait } = setup(t, { running: false, peak: 5 });
  watch.update(60);
  wait(2);
  watch.update(0);
  wait(60);
  assert.deepEqual(events, []);
  assert.equal(watch.memory.peak, 5);
  watch.update(60);
  wait(2);
  watch.update(4.8);
  wait(10);
  assert.deepEqual(events, ['started'], 'a lamp with a high inrush current');
  assert.equal(watch.limit, 1);
});

test('while the outlet is offline nothing changes', t => {
  const { watch, events, wait } = setup(t, { running: true, peak: 2000 });
  watch.update(0.5);
  wait(200);
  watch.update(undefined);
  wait(3600);
  assert.equal(watch.running, true);
  watch.update(0.5);
  wait(299);
  assert.equal(watch.running, true);
  wait(1);
  assert.deepEqual(events, ['finished']);
});

test('after a restart a running appliance is not reported as started again', t => {
  const { watch, events, wait } = setup(t, readMemory(JSON.parse(JSON.stringify({ running: true, peak: 2000 }))));
  watch.update(300);
  wait(600);
  assert.deepEqual(events, []);
  watch.update(0);
  wait(300);
  assert.deepEqual(events, ['finished']);
});

test('a limit from the settings is used as it is', t => {
  const { watch, events, wait } = setup(t, undefined, 25);
  watch.update(20);
  wait(600);
  assert.deepEqual(events, []);
  watch.update(25);
  wait(10);
  assert.deepEqual(events, ['started']);
  assert.equal(watch.limit, 25);
});

test('an outlet that is on and never reports more than 0 watts is reported once', t => {
  const { watch, events, wait } = setup(t);
  watch.update(0, true);
  wait(3600);
  assert.deepEqual(events, [], 'the outlet is off');
  watch.update(0);
  wait(APPLIANCE_SILENT_MS / 1000);
  watch.update(0);
  wait(3600);
  assert.deepEqual(events, ['silent']);
});

test('wrong values in the settings and in the memory are ignored', () => {
  assert.deepEqual([undefined, 0, -3, Number.NaN, '7', 0.5, 20, 999].map(finishMinutes), [5, 5, 5, 5, 5, 0.5, 20, 120]);
  assert.deepEqual([undefined, null, 'x', { peak: 'a', running: 1 }, { peak: -2 }].map(readMemory), Array.from({ length: 5 }, () => ({ running: false, peak: 0 })));
});
