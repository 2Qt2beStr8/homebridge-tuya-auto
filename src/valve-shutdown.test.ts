import assert from 'node:assert/strict';
import test from 'node:test';
import { RunCounter, VALVE_RETRY_SLOW_MS, VALVE_VERIFY_MS, attemptOff, clearShutdown, markOffPending, mayClearAfterCheck, needsOffCheck, offRetryDelay, readShutdown, replaceShutdown, restartProtectionMessage, resumeAction, runTimeFailureMessage, saveOffPending, switchReading, tryPersist, verifyDelivered } from './valve-shutdown.js';
import type { Delivery, OffSteps, Reading, ResumeAction } from './valve-shutdown.js';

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

void test('resumeAction: a reached end time always gives an attempt to switch off, whatever the device says', () => {
  assert.equal(act(NOW - 1, false, false), 'turn-off');
  assert.equal(act(NOW, false, false), 'turn-off');
  assert.equal(act(NOW - 5000, false, true), 'turn-off');
  assert.equal(act(NOW - 5000, false, undefined), 'turn-off');
  assert.equal(act(NOW, false, true), 'turn-off');
});

void test('resumeAction: the reached end time decides before the open order', () => {
  assert.equal(act(NOW - 1, true, false), 'turn-off');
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

interface FakeOptions {
  delivery?: Delivery;
  sendFails?: boolean;
  status?: Reading[];
  readFails?: boolean;
  staleAt?: 'start' | 'send' | 'wait' | 'read';
}

function fake(options: FakeOptions): { steps: OffSteps; calls: string[] } {
  const calls: string[] = [];
  let current = options.staleAt !== 'start';
  const steps: OffSteps = {
    send: () => {
      calls.push('send');
      if (options.staleAt === 'send') {
        current = false;
      }
      return options.sendFails === true ? Promise.reject(new Error('no answer')) : Promise.resolve(options.delivery ?? 'cloud');
    },
    wait: (ms: number) => {
      calls.push(`wait:${String(ms)}`);
      if (options.staleAt === 'wait') {
        current = false;
      }
      return Promise.resolve();
    },
    read: () => {
      calls.push('read');
      if (options.staleAt === 'read') {
        current = false;
      }
      return options.readFails === true ? Promise.reject(new Error('timeout')) : Promise.resolve(options.status ?? []);
    },
    isCurrent: () => current,
  };
  return { steps, calls };
}

const OFF: Reading[] = [{ code: 'switch_1', value: false }];

void test('VALVE_VERIFY_MS is eight seconds', () => {
  assert.equal(VALVE_VERIFY_MS, 8000);
});

void test('switchReading says true or false only for a boolean entry of the code', () => {
  assert.equal(switchReading([{ code: 'switch_1', value: false }], 'switch_1'), false);
  assert.equal(switchReading([{ code: 'switch_1', value: true }], 'switch_1'), true);
  assert.equal(switchReading([], 'switch_1'), undefined);
  assert.equal(switchReading([{ code: 'switch_2', value: false }], 'switch_1'), undefined);
  assert.equal(switchReading([{ code: 'switch_1', value: 'off' }], 'switch_1'), undefined);
  assert.equal(switchReading([{ code: 'switch_1', value: 0 }], 'switch_1'), undefined);
});

void test('verifyDelivered: a local confirmation is enough and nothing is asked', async () => {
  const { steps, calls } = fake({});
  assert.equal(await verifyDelivered(steps, 'switch_1', 'local'), 'confirmed');
  assert.deepEqual(calls, []);
});

void test('verifyDelivered: after the cloud only an answer "off" confirms, asked after eight seconds', async () => {
  const { steps, calls } = fake({ status: OFF });
  assert.equal(await verifyDelivered(steps, 'switch_1', 'cloud'), 'confirmed');
  assert.deepEqual(calls, ['wait:8000', 'read']);
});

void test('verifyDelivered: an answer that is not "off" does not confirm', async () => {
  for (const status of [[{ code: 'switch_1', value: true }], [], [{ code: 'switch_2', value: false }], [{ code: 'switch_1', value: 'off' }]]) {
    const { steps } = fake({ status });
    assert.equal(await verifyDelivered(steps, 'switch_1', 'cloud'), 'unconfirmed');
  }
});

void test('verifyDelivered: a failed read does not confirm and does not throw', async () => {
  const { steps } = fake({ readFails: true });
  assert.equal(await verifyDelivered(steps, 'switch_1', 'cloud'), 'unconfirmed');
});

void test('verifyDelivered: an outdated run gives stale at every step and does nothing more', async () => {
  const atStart = fake({ staleAt: 'start', status: OFF });
  assert.equal(await verifyDelivered(atStart.steps, 'switch_1', 'cloud'), 'stale');
  assert.deepEqual(atStart.calls, []);
  const local = fake({ staleAt: 'start' });
  assert.equal(await verifyDelivered(local.steps, 'switch_1', 'local'), 'stale');
  const duringWait = fake({ staleAt: 'wait', status: OFF });
  assert.equal(await verifyDelivered(duringWait.steps, 'switch_1', 'cloud'), 'stale');
  assert.deepEqual(duringWait.calls, ['wait:8000']);
  const duringRead = fake({ staleAt: 'read', status: OFF });
  assert.equal(await verifyDelivered(duringRead.steps, 'switch_1', 'cloud'), 'stale');
});

void test('attemptOff: a failed command is not confirmed, but stale if the run is outdated', async () => {
  assert.equal(await attemptOff(fake({ sendFails: true }).steps, 'switch_1'), 'unconfirmed');
  assert.equal(await attemptOff(fake({ sendFails: true, staleAt: 'send' }).steps, 'switch_1'), 'stale');
});

void test('attemptOff: a failed command ends the order if the device is offline and was last reported off', async () => {
  const offline = fake({ sendFails: true });
  assert.equal(await attemptOff({ ...offline.steps, assumedOff: () => true }, 'switch_1'), 'confirmed');
  assert.equal(await attemptOff({ ...offline.steps, assumedOff: () => false }, 'switch_1'), 'unconfirmed');
  assert.equal(await attemptOff(offline.steps, 'switch_1'), 'unconfirmed');
});

void test('attemptOff: an outdated run stays stale even if the device is assumed off', async () => {
  const outdated = fake({ sendFails: true, staleAt: 'send' });
  assert.equal(await attemptOff({ ...outdated.steps, assumedOff: () => true }, 'switch_1'), 'stale');
});

void test('attemptOff: a command that was delivered is still verified, whatever assumedOff says', async () => {
  const cloud = fake({ delivery: 'cloud', status: [{ code: 'switch_1', value: true }] });
  assert.equal(await attemptOff({ ...cloud.steps, assumedOff: () => true }, 'switch_1'), 'unconfirmed');
});

void test('attemptOff: local confirms at once, the cloud confirms after the answer, a run outdated while sending is stale', async () => {
  const local = fake({ delivery: 'local' });
  assert.equal(await attemptOff(local.steps, 'switch_1'), 'confirmed');
  assert.deepEqual(local.calls, ['send']);
  const cloud = fake({ delivery: 'cloud', status: OFF });
  assert.equal(await attemptOff(cloud.steps, 'switch_1'), 'confirmed');
  assert.deepEqual(cloud.calls, ['send', 'wait:8000', 'read']);
  assert.equal(await attemptOff(fake({ delivery: 'local', staleAt: 'send' }).steps, 'switch_1'), 'stale');
});

void test('needsOffCheck: only a state "off" of a running timer without open order asks the cloud', () => {
  const base = { reading: false, hasEnd: true, offPending: false, startedAt: 0, lastCheck: 0, now: 100_000 };
  assert.equal(needsOffCheck(base), true);
  assert.equal(needsOffCheck({ ...base, reading: true }), false);
  assert.equal(needsOffCheck({ ...base, reading: undefined }), false);
  assert.equal(needsOffCheck({ ...base, hasEnd: false }), false);
  assert.equal(needsOffCheck({ ...base, offPending: true }), false);
});

void test('needsOffCheck: the grace period after the start and the pause between two checks are exact', () => {
  const base = { reading: false, hasEnd: true, offPending: false, startedAt: 10_000, lastCheck: -100_000, now: 0 };
  assert.equal(needsOffCheck({ ...base, now: 15_000 }), false);
  assert.equal(needsOffCheck({ ...base, now: 15_001 }), true);
  const again = { ...base, startedAt: 0, lastCheck: 100_000 };
  assert.equal(needsOffCheck({ ...again, now: 129_999 }), false);
  assert.equal(needsOffCheck({ ...again, now: 130_000 }), true);
});

void test('mayClearAfterCheck: the timer is cleared only if every condition holds', () => {
  const ok = { reading: false, runCurrent: true, onUnderway: false, offPending: false, sameEnd: true };
  assert.equal(mayClearAfterCheck(ok), true);
  assert.equal(mayClearAfterCheck({ ...ok, reading: true }), false);
  assert.equal(mayClearAfterCheck({ ...ok, reading: undefined }), false);
  assert.equal(mayClearAfterCheck({ ...ok, runCurrent: false }), false);
  assert.equal(mayClearAfterCheck({ ...ok, onUnderway: true }), false);
  assert.equal(mayClearAfterCheck({ ...ok, offPending: true }), false);
  assert.equal(mayClearAfterCheck({ ...ok, sameEnd: false }), false);
});

type Stage = 'none' | 'send' | 'wait' | 'read';

/** An attempt to turn off whose run is checked against a real RunCounter. A command to turn on starts its run at the given step. */
function racing(stage: Stage, delivery: Delivery): { steps: OffSteps; runs: RunCounter } {
  const runs = new RunCounter();
  const run = runs.next('switch_1');
  const turnOnAt = (at: Stage): void => {
    if (at === stage) {
      runs.next('switch_1');
    }
  };
  const steps: OffSteps = {
    send: () => {
      turnOnAt('send');
      return Promise.resolve(delivery);
    },
    wait: () => {
      turnOnAt('wait');
      return Promise.resolve();
    },
    read: () => {
      turnOnAt('read');
      return Promise.resolve(OFF);
    },
    isCurrent: () => runs.isCurrent('switch_1', run),
  };
  return { steps, runs };
}

void test('race: without a turn-on, the cloud confirms and the run stays the same', async () => {
  const cloud = racing('none', 'cloud');
  assert.equal(await attemptOff(cloud.steps, 'switch_1'), 'confirmed');
  assert.equal(cloud.runs.current('switch_1'), 1);
  assert.equal(await attemptOff(racing('none', 'local').steps, 'switch_1'), 'confirmed');
});

void test('race: a turn-on that starts while the cloud answer is awaited makes the old turn-off stale at every step', async () => {
  for (const stage of ['send', 'wait', 'read'] as const) {
    const { steps, runs } = racing(stage, 'cloud');
    assert.equal(await attemptOff(steps, 'switch_1'), 'stale', stage);
    assert.equal(runs.current('switch_1'), 2, stage);
  }
});

void test('race: a turn-on that starts while a local turn-off is sent makes it stale, so a confirmation cannot clear the new run', async () => {
  const { steps, runs } = racing('send', 'local');
  assert.equal(await attemptOff(steps, 'switch_1'), 'stale');
  assert.equal(runs.isCurrent('switch_1', 2), true);
});
