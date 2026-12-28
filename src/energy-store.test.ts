import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { EnergyCounter } from './energy-counter.js';
import { EnergyStore, dayOf, energyOverview } from './energy-store.js';
import { readPrice } from './run-text.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Local time, so the tests work in every time zone. */
const at = (year: number, month: number, day: number, hour = 0): number => new Date(year, month - 1, day, hour).getTime();
const part = (wattHours: number, ms: number, cloudMs = 0, gapMs = 0): { wattHours: number; ms: number; gapMs: number; cloudMs: number } => ({ wattHours, ms, gapMs, cloudMs });
const price = readPrice(0.35, undefined);

function withFile(use: (file: string, folder: string, errors: string[]) => void): void {
  const folder = mkdtempSync(join(tmpdir(), 'tuya-auto-'));
  try {
    use(join(folder, 'energy.json'), folder, []);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Counts a constant power from one time to another, hour by hour. */
function fill(store: EnergyStore, id: string, watts: number, from: number, to: number, cloud = false): void {
  for (let time = from + HOUR; time <= to; time += HOUR) store.add(id, id, part(watts, HOUR, cloud ? HOUR : 0), time - 1);
}

test('a steady power is counted without new readings, an outlet that is off or unknown is not guessed', (t: TestContext) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let wattHours = 0;
  let known = 0;
  let cloud = 0;
  const counter = new EnergyCounter(item => { wattHours += item.wattHours; known += item.ms; cloud += item.cloudMs; });
  const pass = (minutes: number): void => { for (let i = 0; i < minutes; i += 1) t.mock.timers.tick(60_000); };
  counter.update(60, true);
  pass(120);
  counter.update(undefined, true);
  pass(300);
  counter.update(0, true);
  pass(60);
  counter.update(30, false);
  pass(60);
  counter.stop();
  pass(600);
  assert.deepEqual([Math.round(wattHours * 1000) / 1000, known / HOUR, cloud / HOUR], [150, 4, 1]);
});

test('today, this month, last month and the year are shown, the outlet that uses most first', () => {
  // July and August: no clock change in any time zone that matters here.
  withFile((file, _folder, errors) => {
    const store = new EnergyStore(file, message => { errors.push(message); });
    fill(store, 'Router', 8, at(2026, 7, 1), at(2026, 8, 11, 12));
    fill(store, 'Fridge', 40, at(2026, 7, 1), at(2026, 8, 11, 12));
    store.flush();
    const { devices, total } = energyOverview(file, price, at(2026, 8, 11, 12));
    assert.deepEqual(devices.map(device => device.name), ['Fridge', 'Router']);
    assert.deepEqual(devices[0]?.lines, ['Today: 0.48 kWh, 0.17 EUR', 'This month: 10.08 kWh, 3.53 EUR', 'Last month: 29.76 kWh, 10.42 EUR', 'At this rate about 350 kWh a year, 122.64 EUR (based on 29 days)']);
    assert.deepEqual(total, ['This month: 12.10 kWh, 4.23 EUR', 'At this rate about 420 kWh a year, 147.17 EUR (based on 29 days)']);
    assert.equal(devices[0]?.since, undefined, 'both months are complete');
    assert.equal(errors.length, 0);
  });
});

test('a new outlet says since when it is counted, and gets its yearly estimate after one day', () => {
  withFile(file => {
    const store = new EnergyStore(file, () => undefined);
    const start = at(2026, 12, 10, 18);
    fill(store, 'Lamp', 5, start, start + 23 * HOUR);
    store.flush();
    const early = energyOverview(file, undefined, start + 23 * HOUR).devices[0];
    assert.deepEqual(early?.lines, ['Today: 85.0 Wh', 'This month: 0.12 kWh']);
    assert.equal(early?.since, start - 1);
    fill(store, 'Lamp', 5, start + 23 * HOUR, start + 24 * HOUR);
    store.flush();
    assert.equal(energyOverview(file, undefined, start + DAY).devices[0]?.lines.at(-1), 'At this rate about 44 kWh a year (based on 1 day)');
    assert.equal(energyOverview(file, undefined, start + DAY).total.length, 0, 'one outlet needs no total');
  });
});

test('a new outlet is sorted by what it uses right now, and an unused one does not hide the estimate for all', () => {
  withFile(file => {
    const now = at(2026, 12, 31, 12);
    const store = new EnergyStore(file, () => undefined);
    fill(store, 'Old', 500, at(2026, 11, 1), at(2026, 11, 5));
    fill(store, 'Router', 10, at(2026, 12, 1), now);
    fill(store, 'Fridge', 40, at(2026, 12, 1), now);
    store.flush();
    assert.deepEqual(energyOverview(file, undefined, now).total, ['This month: 36.60 kWh', 'At this rate about 438 kWh a year (based on 29 days)']);
    fill(store, 'Heater', 1000, now - 2 * HOUR, now);
    store.flush();
    const { devices, total } = energyOverview(file, undefined, now);
    assert.deepEqual(devices.map(device => device.name), ['Heater', 'Fridge', 'Router', 'Old']);
    assert.equal(total.length, 1, 'not yet, the heater was counted for two hours only');
  });
});

test('a sum with missing time says "at least", one from the cloud says "about"', () => {
  withFile(file => {
    const store = new EnergyStore(file, () => undefined);
    fill(store, 'gap', 100, at(2026, 12, 1), at(2026, 12, 4));
    fill(store, 'gap', 100, at(2026, 12, 6), at(2026, 12, 11));
    fill(store, 'cloud', 50, at(2026, 12, 1), at(2026, 12, 11), true);
    store.flush();
    const lines = Object.fromEntries(energyOverview(file, undefined, at(2026, 12, 11)).devices.map(device => [device.name, device.lines]));
    assert.equal(lines['gap']?.[1], 'This month: at least 19.20 kWh');
    assert.equal(lines['gap']?.[2], 'At this rate about 876 kWh a year (based on 8 days)', 'the missing days do not lower the estimate');
    assert.equal(lines['cloud']?.[1], 'This month: about 12.00 kWh');
  });
});

test('a day ends at midnight of the local time, and what is new is added to what is in the file', () => {
  withFile(file => {
    for (const [hour, day] of [[at(2026, 12, 31, 23), '2026-12-31'], [at(2027, 1, 1, 0), '2027-01-01']] as const) {
      assert.equal(dayOf(hour), day);
      const store = new EnergyStore(file, () => undefined);
      store.add('a', 'A', part(10, HOUR), hour);
      store.flush();
      store.flush();
      store.add('a', 'New name', part(5, HOUR), hour);
      store.flush();
    }
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { a: { name: string; days: object; months: object } };
    assert.deepEqual([saved.a.name, saved.a.days, saved.a.months], ['New name', { '2026-12-31': [15, 2 * HOUR, 0, 0], '2027-01-01': [15, 2 * HOUR, 0, 0] }, { '2026-12': [15, 2 * HOUR, 0, 0], '2027-01': [15, 2 * HOUR, 0, 0] }]);
  });
});

test('old days and months are dropped, so the file stays small', () => {
  withFile(file => {
    const store = new EnergyStore(file, () => undefined);
    for (let day = 0; day < 1000; day += 1) store.add('a', 'A', part(1, HOUR), at(2024, 1, 1, 12) + day * DAY);
    store.flush();
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { a: { days: object; months: object } };
    assert.equal(Object.keys(saved.a.days).length, 62);
    assert.equal(Object.keys(saved.a.months).length, 25);
    assert.equal(Object.keys(saved.a.days).at(-1), dayOf(at(2024, 1, 1, 12) + 999 * DAY));
  });
});

test('an outlet that is only plugged in now and then is not taken for one that runs all the time', () => {
  withFile(file => {
    const now = at(2026, 7, 31);
    const store = new EnergyStore(file, () => undefined);
    // Two hours a day with 1000 watts. The rest of the day it is unplugged.
    for (let day = 0; day < 30; day += 1) {
      store.add('heater', 'Heater', part(2000, 2 * HOUR), at(2026, 7, 1, 2) + day * DAY);
      store.add('heater', 'Heater', part(0, 0, 0, 22 * HOUR), at(2026, 7, 1, 23) + day * DAY);
    }
    store.flush();
    assert.deepEqual(energyOverview(file, undefined, now).devices[0]?.lines, ['Today: 0.0 Wh', 'This month: at least 60.00 kWh', 'At this rate about 730 kWh a year (based on 29 days)']);
  });
});

test('a file that cannot be read right now is not replaced', () => {
  withFile((file, _folder, errors) => {
    // A folder in its place cannot be read as a file, whoever runs the tests.
    mkdirSync(file);
    const store = new EnergyStore(file, message => { errors.push(message); });
    store.add('a', 'A', part(10, HOUR), at(2026, 12, 1, 5));
    store.flush();
    assert.deepEqual(errors, ['the file cannot be read right now']);
    rmSync(file, { recursive: true });
    store.flush();
    assert.equal(energyOverview(file, undefined, at(2026, 12, 1, 6)).devices.length, 1, 'kept for the next time');
  });
});

test('a clock that is set neither adds energy nor time', (t: TestContext) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let wattHours = 0;
  let time = 0;
  const counter = new EnergyCounter(item => { wattHours += item.wattHours; time += item.ms + item.gapMs; });
  counter.update(60, true);
  t.mock.timers.tick(60_000);
  t.mock.timers.setTime(Date.now() + 5 * DAY);
  counter.update(60, true);
  t.mock.timers.tick(60_000);
  counter.stop();
  assert.deepEqual([Math.round(wattHours * 1000) / 1000, time], [2, 120_000]);
});

test('nothing is lost if the file cannot be written for a while, and a damaged file starts fresh', () => {
  withFile((file, folder, errors) => {
    const missing = join(folder, 'later', 'energy.json');
    const store = new EnergyStore(missing, message => { errors.push(message); });
    store.add('a', 'A', part(10, HOUR), at(2026, 12, 1, 5));
    store.flush();
    assert.equal(errors.length, 1);
    mkdirSync(join(folder, 'later'));
    chmodSync(join(folder, 'later'), 0o700);
    store.add('a', 'A', part(10, HOUR), at(2026, 12, 1, 6));
    store.flush();
    assert.equal(energyOverview(missing, undefined, at(2026, 12, 1, 6)).devices[0]?.lines[0], 'Today: 20.0 Wh');
    for (const text of ['{', '[]', '{"a":5}', '{"a":{"name":"A","since":1,"until":2,"days":{"2026-12-01":["x"]},"months":7}}']) {
      writeFileSync(file, text);
      assert.equal(energyOverview(file, undefined, at(2026, 12, 1)).devices.length, 0);
    }
  });
});

test('outlets without any use share one line, and those that could not be reached another', () => {
  withFile(file => {
    const now = at(2026, 12, 27, 10);
    const store = new EnergyStore(file, () => undefined);
    store.add('nas', 'NAS', part(8.3, HOUR), now);
    store.add('b', 'Blanket', part(0, HOUR), now);
    store.add('a', 'Backup', part(0.01, HOUR), now);
    store.add('u', 'Unused', part(0, 0, 0, HOUR), now);
    store.flush();
    const { devices, others, total } = energyOverview(file, price, now);
    assert.deepEqual(devices.map(device => device.name), ['NAS']);
    assert.deepEqual(others, ['Nothing used: Backup, Blanket', 'Could not be reached: Unused']);
    assert.equal(total.length, 0, 'it would only repeat the one outlet');
  });
});
