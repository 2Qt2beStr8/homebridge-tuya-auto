import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { AlwaysOnWatch, readAlwaysOn } from './always-on.js';
import type { AlwaysOnMemory } from './always-on.js';

interface Setup {
  watch: AlwaysOnWatch;
  events: string[];
  /** Power, or what is wrong with the outlet, for so many minutes. */
  pass: (state: number | 'off' | 'unreachable' | 'unknown', minutes: number) => void;
}

function setup(t: TestContext, options: { pause?: number; watts?: number; measures?: boolean; memory?: AlwaysOnMemory } = {}): Setup {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const events: string[] = [];
  const watch = new AlwaysOnWatch(
    { pauseMs: (options.pause ?? 180) * 60_000, watts: options.watts, measures: options.measures ?? true },
    options.memory ?? { peak: 0, outlet: false, idle: false },
    { onChange: reason => { events.push(reason ?? 'ok'); }, onSilent: () => { events.push('silent'); } },
  );
  return {
    watch,
    events,
    pass: (state, minutes) => {
      // An outlet that is off or away keeps its last reading.
      watch.update({ reachable: state !== 'unreachable', on: state !== 'off', power: state === 'unknown' ? undefined : typeof state === 'number' ? state : 80 });
      t.mock.timers.tick(minutes * 60_000);
    },
  };
}

test('a freezer that cools now and then is fine, and one that stays warm is told once', t => {
  const { watch, events, pass } = setup(t);
  for (let day = 0; day < 20; day += 1) {
    pass(85, 25);
    pass(1.5, 170);
  }
  assert.equal(watch.limit, 8.5);
  assert.equal(events.length, 0);
  pass(85, 25);
  pass(1.5, 179);
  assert.equal(events.length, 0);
  pass(1.6, 1);
  assert.deepEqual(events, ['idle']);
  pass(1.5, 600);
  assert.deepEqual(events, ['idle']);
  pass(85, 1);
  assert.deepEqual(events, ['idle', 'ok']);
  assert.equal(watch.stopped, false);
});

test('an outlet that is off or away is told after ten minutes, a short interruption is not', t => {
  for (const reason of ['off', 'unreachable'] as const) {
    const { events, pass } = setup(t);
    pass(85, 5);
    pass(reason, 9);
    pass(85, 5);
    pass(reason, 9);
    assert.equal(events.length, 0);
    pass(reason, 1);
    assert.deepEqual(events, [reason]);
    pass(2, 5);
    assert.deepEqual(events, [reason, 'ok'], 'the outlet is back, and the compressor may still pause');
    t.mock.timers.reset();
  }
});

test('a pause goes on while the outlet is off or away for a moment', t => {
  const { events, pass } = setup(t);
  pass(85, 5);
  pass(2, 100);
  pass('unreachable', 5);
  pass(2, 70);
  pass('unknown', 4);
  assert.equal(events.length, 0);
  pass(2, 1);
  assert.deepEqual(events, ['idle']);
});

test('after a long time off the alarm ends only when the appliance uses power again', t => {
  const { events, pass } = setup(t);
  pass(85, 5);
  pass('off', 200);
  pass(2, 5);
  assert.deepEqual(events, ['off']);
  pass(85, 1);
  assert.deepEqual(events, ['off', 'ok']);
});

test('a server that needs less than before, but still runs, is not told', t => {
  const { watch, events, pass } = setup(t, { pause: 10 });
  pass(48.6, 5);
  pass(11, 600);
  assert.equal(events.length, 0);
  pass(0.8, 10);
  assert.deepEqual(events, ['idle']);
  assert.equal(watch.limit.toFixed(2), '4.86');
});

test('a short pause setting also shortens the time for an outlet that is off, and the own limit in watts counts', t => {
  const { watch, events, pass } = setup(t, { pause: 2, watts: 30 });
  assert.equal(watch.limit, 30);
  pass(40, 5);
  pass('off', 2);
  assert.deepEqual(events, ['off']);
  pass(40, 1);
  pass(29, 2);
  assert.deepEqual(events, ['off', 'ok', 'idle']);
});

test('an outlet that always reports 0 W is not called stopped, but the user is told once', t => {
  const { events, pass } = setup(t, { pause: 60 });
  pass(0, 59);
  assert.equal(events.length, 0);
  pass(0, 300);
  pass('off', 5);
  pass(0, 300);
  assert.deepEqual(events, ['silent']);
  pass('off', 70);
  pass(0, 1);
  assert.deepEqual(events, ['silent', 'off', 'ok']);
});

test('an outlet that does not measure its power is only checked for being on and reachable', t => {
  const { events, pass } = setup(t, { measures: false, pause: 60 });
  pass('unknown', 600);
  assert.equal(events.length, 0);
  pass('off', 300);
  pass('unknown', 1);
  assert.deepEqual(events, ['off', 'ok']);
});

test('an open alarm is neither told again after a restart nor forgotten', t => {
  const { watch, events, pass } = setup(t, { memory: readAlwaysOn({ peak: 85, outlet: true, idle: false }) });
  assert.equal(watch.stopped, true);
  pass('off', 60);
  assert.equal(events.length, 0);
  pass(85, 1);
  assert.deepEqual(events, ['ok']);
});

test('nothing is told after the watch was stopped', t => {
  const { watch, events, pass } = setup(t);
  pass(85, 5);
  pass('off', 1);
  watch.stop();
  t.mock.timers.tick(24 * 3_600_000);
  assert.equal(events.length, 0);
});

test('a damaged memory starts fresh', () => {
  for (const value of [undefined, null, 5, {}, { peak: 'x', outlet: 1, idle: 'yes' }, { peak: -3 }]) {
    assert.deepEqual(readAlwaysOn(value), { peak: 0, outlet: false, idle: false });
  }
});
