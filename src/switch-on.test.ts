import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { SwitchOnAgain, readSwitchOn } from './switch-on.js';
import type { SwitchOnMemory } from './switch-on.js';

interface Setup {
  again: SwitchOnAgain;
  sent: string[];
  events: string[];
  minutes: (count: number) => void;
}

function setup(t: TestContext, options: { codes?: string[]; memory?: SwitchOnMemory; fails?: boolean; clock?: false } = {}): Setup {
  if (options.clock !== false) t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sent: string[] = [];
  const events: string[] = [];
  const again = new SwitchOnAgain(
    {
      codes: options.codes ?? ['switch_1'],
      send: code => { sent.push(code); return options.fails ? Promise.reject(new Error('no answer')) : Promise.resolve(); },
      onEvent: event => { events.push(event); },
    },
    options.memory ?? readSwitchOn(undefined),
  );
  return { again, sent, events, minutes: count => { for (let i = 0; i < count * 2; i += 1) t.mock.timers.tick(30_000); } };
}

test('an outlet that was switched off is on again after a minute', t => {
  const { again, sent, events, minutes } = setup(t);
  again.update('on', ['switch_1']);
  again.update('off', []);
  minutes(0.5);
  assert.equal(sent.length, 0);
  minutes(0.5);
  assert.deepEqual(sent, ['switch_1']);
  again.update('on', ['switch_1']);
  minutes(60);
  assert.equal(sent.length, 1);
  assert.deepEqual(events, ['waiting', 'done']);
});

test('switched off a second time within ten minutes it stays off, until somebody switches it on', t => {
  const { again, sent, events, minutes } = setup(t);
  again.update('on', ['switch_1']);
  again.update('off', []);
  minutes(1);
  again.update('on', ['switch_1']);
  minutes(9);
  again.update('off', []);
  minutes(24 * 60);
  assert.equal(sent.length, 1);
  assert.equal(events.at(-1), 'stays-off');

  const restarted = setup(t, { clock: false, memory: readSwitchOn(JSON.parse(JSON.stringify(again.memory))) });
  restarted.again.update('off', []);
  restarted.minutes(60);
  assert.equal(restarted.sent.length, 0, 'also after a restart');
  restarted.again.update('on', ['switch_1']);
  restarted.minutes(1);
  restarted.again.update('off', []);
  restarted.minutes(1);
  assert.equal(restarted.sent.length, 1, 'it helps again');
});

test('switched off again after more than ten minutes it is switched on again', t => {
  const { again, sent, minutes } = setup(t);
  again.update('on', ['switch_1']);
  for (let i = 1; i <= 3; i += 1) {
    again.update('off', []);
    minutes(1);
    again.update('on', ['switch_1']);
    minutes(10);
    assert.equal(sent.length, i);
  }
});

test('an outlet that comes back switched off after a power cut is switched on, however short the time', t => {
  const { again, sent, minutes } = setup(t);
  again.update('on', ['switch_1']);
  for (let i = 1; i <= 2; i += 1) {
    again.update('away', []);
    minutes(3);
    assert.equal(sent.length, i - 1, 'nothing is sent while it is away');
    again.update('off', []);
    minutes(1);
    assert.equal(sent.length, i);
    again.update('on', ['switch_1']);
  }
});

test('nothing is sent to an outlet that is away meanwhile', t => {
  const { again, sent, minutes } = setup(t);
  again.update('on', ['switch_1']);
  again.update('off', []);
  minutes(0.5);
  again.update('away', []);
  minutes(60);
  assert.equal(sent.length, 0);
});

test('whoever switches it on first is faster than the plugin', t => {
  const { again, sent, events, minutes } = setup(t);
  again.update('on', ['switch_1']);
  again.update('off', []);
  minutes(0.5);
  again.update('on', ['switch_1']);
  minutes(1);
  again.update('off', []);
  assert.deepEqual(events, ['waiting', 'waiting'], 'and that does not count as the second time');
  assert.equal(sent.length, 0);
});

test('if the outlet does not react, the plugin tries five times and then every quarter of an hour', async t => {
  const { again, sent, events, minutes } = setup(t, { fails: true });
  again.update('off', []);
  minutes(1);
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
  minutes(4);
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
  assert.equal(sent.length, 5);
  assert.deepEqual(events, ['waiting', 'failed']);
  minutes(1 + 45);
  assert.equal(sent.length, 9);
  assert.deepEqual(events, ['waiting', 'failed', 'slow']);
  again.update('off', []);
  again.stop();
  minutes(60);
  assert.equal(sent.length, 9);
});

test('after a failed attempt, switching it on is not taken for the plugin', async t => {
  const { again, events, minutes } = setup(t, { fails: true });
  again.update('on', ['switch_1']);
  again.update('off', []);
  minutes(1);
  await new Promise(done => { setImmediate(done); });
  again.update('on', ['switch_1']);
  assert.deepEqual(events, ['waiting', 'failed']);
  again.update('off', []);
  assert.equal(events.at(-1), 'waiting', 'it does not count as switched off a second time');
});

test('with several switches only those are switched on that were on before', t => {
  const codes = ['switch_1', 'switch_2', 'switch_3'];
  const known = setup(t, { codes });
  known.again.update('on', ['switch_1', 'switch_3']);
  known.again.update('on', ['switch_3']);
  known.again.update('off', []);
  known.minutes(1);
  assert.deepEqual(known.sent, ['switch_3']);

  const unknown = setup(t, { codes, clock: false });
  unknown.again.update('off', []);
  unknown.minutes(60);
  assert.deepEqual([unknown.sent, unknown.events], [[], []]);
});

test('a damaged memory starts fresh', () => {
  for (const value of [undefined, null, 7, {}, { codes: 'x', onAt: 'y', stayOff: 1 }]) {
    assert.deepEqual(readSwitchOn(value), { codes: [], onAt: undefined, stayOff: false });
  }
  assert.deepEqual(readSwitchOn({ codes: ['a', 5], onAt: 3, stayOff: true }), { codes: ['a'], onAt: 3, stayOff: true });
});
