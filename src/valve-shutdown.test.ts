import assert from 'node:assert/strict';
import test from 'node:test';
import { RunCounter, VALVE_RETRY_SLOW_MS, clearShutdown, markOffPending, offRetryDelay, readShutdown, replaceShutdown, restartProtectionMessage, resumeAction, runTimeFailureMessage, saveOffPending, tryPersist } from './valve-shutdown.js';
import type { ResumeAction } from './valve-shutdown.js';

const NOW = 10_000;

function act(endsAt: number | undefined, offPending: boolean, on: boolean | undefined): ResumeAction {
  return resumeAction({ endsAt, offPending, on, now: NOW });
}

void test('offRetryDelay is 30 seconds for ten attempts, then five minutes', () => {
  assert.equal(offRetryDelay(1), 30_000);
  assert.equal(offRetryDelay(9), 30_000);
  assert.equal(offRetryDelay(10), VALVE_RETRY_SLOW_MS);
  assert.equal(offRetryDelay(11), 300_000);
  assert.equal(offRetryDelay(1000), 300_000);
});

void test('resumeAction: a reached end time always gives an attempt to switch off, also if the device says off', () => {
  assert.equal(act(NOW - 1, false, false), 'turn-off-once');
  assert.equal(act(NOW, false, false), 'turn-off-once');
  assert.equal(act(NOW - 5000, false, true), 'turn-off');
  assert.equal(act(NOW - 5000, false, undefined), 'turn-off');
  assert.equal(act(NOW, false, true), 'turn-off');
});

void test('resumeAction: the reached end time decides before the open order', () => {
  assert.equal(act(NOW - 1, true, false), 'turn-off-once');
  assert.equal(act(NOW - 1, true, true), 'turn-off');
  assert.equal(act(NOW - 1, true, undefined), 'turn-off');
});

void test('resumeAction: an open order is never dropped while the state is on or not known', () => {
  assert.equal(act(undefined, true, true), 'turn-off');
  assert.equal(act(undefined, true, undefined), 'turn-off');
  assert.equal(act(NOW + 60_000, true, true), 'turn-off');
  assert.equal(act(NOW + 60_000, true, undefined), 'turn-off');
});

void test('resumeAction: an open order is dropped when the device says off and the end time is not reached', () => {
  assert.equal(act(undefined, true, false), 'drop');
  assert.equal(act(NOW + 60_000, true, false), 'drop');
});

void test('resumeAction: an end time in the future continues, also if the state is not known', () => {
  assert.equal(act(NOW + 1, false, true), 'resume');
  assert.equal(act(NOW + 60_000, false, undefined), 'resume');
  assert.equal(act(NOW + 60_000, false, false), 'drop');
});

void test('resumeAction: nothing stored means nothing to do', () => {
  assert.equal(act(undefined, false, true), 'drop');
  assert.equal(act(undefined, false, undefined), 'drop');
  assert.equal(act(undefined, false, false), 'drop');
});

void test('the stored shutdown is read, marked and cleared', () => {
  const context: Record<string, unknown> = {};
  assert.deepEqual(readShutdown(context, 'switch_1'), { endsAt: undefined, offPending: false });
  context['valveEnd:switch_1'] = 5000;
  assert.deepEqual(readShutdown(context, 'switch_1'), { endsAt: 5000, offPending: false });
  markOffPending(context, 'switch_1', 6000);
  assert.deepEqual(readShutdown(context, 'switch_1'), { endsAt: 5000, offPending: true });
  clearShutdown(context, 'switch_1');
  assert.deepEqual(readShutdown(context, 'switch_1'), { endsAt: undefined, offPending: false });
});

void test('readShutdown ignores values that are not numbers and works with an old cache', () => {
  const context: Record<string, unknown> = { 'valveEnd:switch': 'soon', 'valveOff:switch': true, 'valveDuration:switch': 600 };
  assert.deepEqual(readShutdown(context, 'switch'), { endsAt: undefined, offPending: false });
  assert.deepEqual(readShutdown({ 'valveEnd:switch': Number.NaN }, 'switch'), { endsAt: undefined, offPending: false });
  assert.deepEqual(readShutdown({ 'valveEnd:switch': 7000 }, 'switch'), { endsAt: 7000, offPending: false });
});

void test('the shutdown of one switch does not touch another switch', () => {
  const context: Record<string, unknown> = { 'valveEnd:switch_1': 1000, 'valveEnd:switch_2': 2000 };
  markOffPending(context, 'switch_1', 3000);
  clearShutdown(context, 'switch_1');
  assert.deepEqual(readShutdown(context, 'switch_2'), { endsAt: 2000, offPending: false });
});

void test('tryPersist reports a save that works and a save that throws', () => {
  assert.deepEqual(tryPersist(() => undefined), { ok: true });
  const failed = tryPersist(() => {
    throw new Error('disk full');
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.error, 'disk full');
});

void test('replaceShutdown writes the new end time before it saves and clears the open order', () => {
  const context: Record<string, unknown> = { 'valveEnd:switch': 5000, 'valveOff:switch': 6000 };
  let seen: unknown[] = [];
  let calls = 0;
  const result = replaceShutdown(context, 'switch', 99_000, () => {
    calls += 1;
    seen = [context['valveEnd:switch'], context['valveOff:switch']];
  });
  assert.equal(result.ok, true);
  assert.equal(calls, 1);
  assert.deepEqual(seen, [99_000, undefined]);
  assert.deepEqual(readShutdown(context, 'switch'), { endsAt: 99_000, offPending: false });
});

void test('replaceShutdown keeps the old end time and the open order if the save fails', () => {
  const context: Record<string, unknown> = { 'valveEnd:switch': 5000, 'valveOff:switch': 6000 };
  const result = replaceShutdown(context, 'switch', 99_000, () => {
    throw new Error('disk full');
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'disk full');
  assert.deepEqual(readShutdown(context, 'switch'), { endsAt: 5000, offPending: true });
});

void test('replaceShutdown leaves nothing behind if there was nothing before and the save fails', () => {
  const context: Record<string, unknown> = {};
  const result = replaceShutdown(context, 'switch', 99_000, () => {
    throw new Error('read-only');
  });
  assert.equal(result.ok, false);
  assert.deepEqual(readShutdown(context, 'switch'), { endsAt: undefined, offPending: false });
});

void test('saveOffPending marks the order, and reports a failed save without losing the mark in memory', () => {
  const context: Record<string, unknown> = { 'valveEnd:switch': 5000 };
  const good = saveOffPending(context, 'switch', 6000, () => undefined);
  assert.equal(good.ok, true);
  assert.deepEqual(readShutdown(context, 'switch'), { endsAt: 5000, offPending: true });
  clearShutdown(context, 'switch');
  context['valveEnd:switch'] = 5000;
  const bad = saveOffPending(context, 'switch', 6000, () => {
    throw new Error('disk full');
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'disk full');
  assert.deepEqual(readShutdown(context, 'switch'), { endsAt: 5000, offPending: true });
});

void test('saveOffPending never removes the stored end time, also if the save fails', () => {
  const context: Record<string, unknown> = { 'valveEnd:switch': 5000 };
  saveOffPending(context, 'switch', 6000, () => {
    throw new Error('disk full');
  });
  assert.equal(context['valveEnd:switch'], 5000);
});

void test('RunCounter counts the runs of every switch on its own', () => {
  const runs = new RunCounter();
  assert.equal(runs.current('switch_1'), 0);
  assert.equal(runs.next('switch_1'), 1);
  assert.equal(runs.next('switch_1'), 2);
  assert.equal(runs.current('switch_1'), 2);
  assert.equal(runs.current('switch_2'), 0);
});

void test('RunCounter finds an attempt of an older run', () => {
  const runs = new RunCounter();
  const first = runs.next('switch');
  assert.equal(runs.isCurrent('switch', first), true);
  runs.next('switch');
  assert.equal(runs.isCurrent('switch', first), false);
  assert.equal(runs.isCurrent('switch', runs.current('switch')), true);
});

void test('RunCounter: an attempt from before the first run is out of date after the first run starts', () => {
  const runs = new RunCounter();
  const before = runs.current('switch');
  assert.equal(runs.isCurrent('switch', before), true);
  runs.next('switch');
  assert.equal(runs.isCurrent('switch', before), false);
});

void test('the warning about the run time names the code, the longest run time and the timer of the plugin', () => {
  const message = runTimeFailureMessage('Garden pump', 'Duration', 'Command failed: timeout', 1800, 600);
  assert.ok(message.includes('Garden pump'));
  assert.ok(message.includes('(Duration)'));
  assert.ok(message.includes('Command failed: timeout'));
  assert.ok(message.includes('at most 1800 seconds'));
  assert.ok(message.includes('after 600 seconds'));
  assert.ok(!message.includes('undefined'));
});

void test('the error about the restart protection says what is lost and gives the reason', () => {
  const message = restartProtectionMessage('Garden pump', 'disk full');
  assert.ok(message.includes('Garden pump'));
  assert.ok(message.includes('disk full'));
  assert.ok(message.includes('cannot switch it off by itself'));
});
