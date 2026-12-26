import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { RunMeter, readMeter } from './run-meter.js';
import type { MeterMemory, Run } from './run-meter.js';

const LIMIT = 10;
const MINUTE = 60_000;

function setup(t: TestContext, memory: MeterMemory = {}): { meter: RunMeter; power: (watts: number | undefined, minutes: number, running?: boolean, local?: boolean) => void } {
  const meter = new RunMeter(memory);
  return {
    meter,
    power: (watts, minutes, running = true, local = true) => {
      meter.update(watts, watts !== undefined && watts >= LIMIT, running, local);
      for (let done = 0; done < minutes; done += 1) t.mock.timers.tick(MINUTE);
    },
  };
}

function rounded(run: Run | undefined): object | undefined {
  return run && { wattHours: Math.round(run.wattHours * 10) / 10, minutes: run.ms / MINUTE, complete: run.complete, estimate: run.estimate };
}

const clock = { apis: ['setTimeout', 'Date'] as ('setTimeout' | 'Date')[] };

test('a washing machine: breaks belong to the run, the time until it counts as finished does not', t => {
  t.mock.timers.enable(clock);
  const { meter, power } = setup(t);
  power(2, 30, false);
  power(2000, 30, false);
  power(3, 4);
  power(300, 60);
  power(3, 5);
  assert.deepEqual(rounded(meter.finish()), { wattHours: 1300.2, minutes: 94, complete: true, estimate: false });
  assert.equal(meter.finish(), undefined, 'a run is told only once');
});

test('a short peak is no run, and the next run starts at zero', t => {
  t.mock.timers.enable(clock);
  const { meter, power } = setup(t);
  power(2000, 0, false);
  t.mock.timers.tick(5_000);
  power(1, 60, false);
  assert.equal(meter.memory.run, undefined);
  power(600, 10, false);
  power(0, 0);
  assert.deepEqual(rounded(meter.finish()), { wattHours: 100, minutes: 10, complete: true, estimate: false });
});

test('a short restart is bridged, a long one makes the energy incomplete', t => {
  t.mock.timers.enable(clock);
  for (const [pause, expected] of [[2, { wattHours: 220, minutes: 22, complete: true, estimate: false }], [30, { wattHours: 200, minutes: 50, complete: false, estimate: false }]] as const) {
    const first = setup(t);
    first.power(600, 10, false);
    first.meter.stop();
    const stored: unknown = JSON.parse(JSON.stringify(first.meter.memory));
    t.mock.timers.tick(pause * MINUTE);
    const second = setup(t, readMeter(stored));
    second.power(600, 10);
    second.power(0, 0);
    assert.deepEqual(rounded(second.meter.finish()), expected);
  }
});

test('an outlet that is offline for a while makes the energy incomplete, but not after the last work', t => {
  t.mock.timers.enable(clock);
  const { meter, power } = setup(t);
  power(600, 10, false);
  power(undefined, 7);
  power(600, 10);
  power(2, 1);
  power(undefined, 20);
  power(2, 5);
  assert.deepEqual(rounded(meter.finish()), { wattHours: 200, minutes: 27, complete: false, estimate: false });
});

test('readings from the cloud make the energy an estimate, a few seconds of them do not', t => {
  t.mock.timers.enable(clock);
  const { meter, power } = setup(t);
  power(600, 1, false, false);
  power(600, 29);
  power(0, 0);
  assert.equal(meter.finish()?.estimate, false);
  power(600, 10, false, false);
  power(600, 10);
  power(0, 0);
  assert.deepEqual(rounded(meter.finish()), { wattHours: 200, minutes: 20, complete: true, estimate: true });
});

test('a clock that is set does not add energy', t => {
  t.mock.timers.enable(clock);
  const { meter, power } = setup(t);
  power(2000, 3, false);
  t.mock.timers.setTime(Date.now() + 5 * 24 * 60 * MINUTE);
  power(2000, 0);
  t.mock.timers.setTime(1_000);
  power(2000, 3);
  power(0, 0);
  const run = meter.finish();
  assert.equal(Math.round(run?.wattHours ?? 0), 200);
  assert.equal(run?.complete, false);
});

test('a damaged memory is dropped', () => {
  for (const value of [undefined, null, 5, {}, { run: null }, { run: { wattHours: 'x' } }, { run: { wattHours: 1, ms: 1, gapMs: 0, cloudMs: 0, start: 1 } }, { run: { wattHours: -1, ms: 1, gapMs: 0, cloudMs: 0, start: 1, at: 1 } }]) {
    assert.deepEqual(readMeter(value), {});
  }
});
