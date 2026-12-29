import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { RUNS_KEPT, RunStore, runOverview } from './run-store.js';
import type { Run } from './run-meter.js';
import { costText, durationText, energyText, priceHint, readPrice, runSentence } from './run-text.js';

const HOUR = 3_600_000;
const run = (start: number, wattHours: number, more: Partial<Run> = {}): Run => ({ start, ms: HOUR, wattHours, complete: true, estimate: false, ...more });

function withFile(use: (file: string, folder: string) => void): void {
  const folder = mkdtempSync(join(tmpdir(), 'tuya-auto-'));
  try {
    use(join(folder, 'runs.json'), folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

test('energy, cost and duration are easy to read', () => {
  assert.deepEqual([0.83, 99.9, 99.96, 840, 1100].map(wattHours => energyText(wattHours)), ['0.8 Wh', '99.9 Wh', '0.10 kWh', '0.84 kWh', '1.10 kWh']);
  assert.deepEqual([20_000, 59_700, 42 * 60_000, HOUR, 6_720_000].map(durationText), ['20 s', '1 min', '42 min', '1 h', '1 h 52 min']);
  const price = readPrice(0.35, undefined);
  assert.deepEqual([costText(840, price), costText(1, price), costText(840, undefined)], ['0.29 EUR', 'less than 0.01 EUR', undefined]);
});

test('only a price that makes sense is used', () => {
  assert.deepEqual(readPrice(0.3, ' CHF '), { perKwh: 0.3, currency: 'CHF' });
  assert.deepEqual([undefined, 0, -1, Number.NaN, '0.3'].map(value => readPrice(value, 'EUR')), [undefined, undefined, undefined, undefined, undefined]);
});

test('the sentence for the log says how exact the energy is', () => {
  const price = readPrice(0.35, undefined);
  assert.equal(runSentence(run(0, 840, { ms: 6_720_000 }), price), 'It ran for 1 h 52 min and used 0.84 kWh (0.29 EUR).');
  assert.equal(runSentence(run(0, 840), undefined), 'It ran for 1 h and used 0.84 kWh.');
  assert.match(runSentence(run(0, 840, { estimate: true }), undefined), /used about 0\.84 kWh\. The readings came from the cloud\./);
  assert.match(runSentence(run(0, 840, { complete: false }), undefined), /used at least 0\.84 kWh\. The power was not known all the time\./);
});

test('the last runs of every appliance are kept and shown, the newest first', () => {
  withFile((file, folder) => {
    const errors: string[] = [];
    const store = new RunStore(file, message => { errors.push(message); });
    for (let i = 1; i <= RUNS_KEPT + 3; i += 1) store.add('a', 'Washer', run(i, 1000));
    new RunStore(file, message => { errors.push(message); }).add('b', 'Coffee', run(500, 80));
    store.add('a', 'Washing machine', run(1000, 1420, { complete: false }));
    const [first, second] = runOverview(file, readPrice(0.5, 'CHF'));
    assert.equal(first?.name, 'Washing machine', 'the name of the last run');
    assert.equal(first?.runs.length, RUNS_KEPT);
    assert.deepEqual(first?.runs[0], { start: 1000, text: '1 h, at least 1.42 kWh, 0.71 CHF' });
    assert.equal(first?.average, 'Average of 19 runs: 1.00 kWh, 0.50 CHF', 'without the incomplete run');
    assert.deepEqual(second, { name: 'Coffee', average: undefined, runs: [{ start: 500, text: '1 h, 80.0 Wh, 0.04 CHF' }] });
    assert.deepEqual(readdirSync(folder), ['runs.json']);
    assert.equal(errors.length, 0);
  });
});

test('a missing or damaged file shows no runs, and a folder that cannot be written is told', () => {
  withFile((file, folder) => {
    assert.equal(runOverview(file, undefined).length, 0);
    for (const text of ['{', '[]', '{"a":1}', '{"a":{"name":"x","runs":[{"start":1}]}}']) {
      writeFileSync(file, text);
      assert.equal(runOverview(file, undefined).length, 0);
    }
    const errors: string[] = [];
    new RunStore(join(folder, 'missing', 'runs.json'), message => { errors.push(message); }).add('a', 'x', run(1, 1));
    assert.equal(errors.length, 1);
    new RunStore(file, message => { errors.push(message); }).add('a', 'x', run(1, 1.23456));
    assert.match(readFileSync(file, 'utf8'), /"wattHours": 1\.235/);
  });
});

test('a price in cents is noticed, but a high number is normal in other currencies', () => {
  assert.match(priceHint(readPrice(30, undefined)) ?? '', /^The price of 30 EUR per kWh is very high\. Was it entered in cents/);
  for (const [value, currency] of [[0.35, 'EUR'], [1.2, 'eur'], [31, 'JPY'], [38, 'HUF'], [undefined, 'EUR']] as const) assert.equal(priceHint(readPrice(value, currency)), undefined);
  assert.equal(costText(0, readPrice(0.35, 'EUR')), '0.00 EUR');
});
