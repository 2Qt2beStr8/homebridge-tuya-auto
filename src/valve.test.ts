import assert from 'node:assert/strict';
import test from 'node:test';
import type { SchemaEntry } from './tuya/types.js';
import { clampDuration, countdownFor, countdownValue, limitStoredDuration, remainingSeconds, wantsValve } from './valve.js';

function entry(code: string, type: string, mode: string, property: Record<string, unknown>): SchemaEntry {
  return { code, type, mode, property } as unknown as SchemaEntry;
}

void test('wantsValve follows the entry first and the category second', () => {
  assert.equal(wantsValve('valve', 'kg'), true);
  assert.equal(wantsValve('switch', 'sfkzq'), false);
  assert.equal(wantsValve(undefined, 'sfkzq'), true);
  assert.equal(wantsValve(undefined, 'ggq'), true);
  assert.equal(wantsValve(undefined, 'kg'), false);
});

void test('clampDuration never returns 0 and keeps the value in range', () => {
  assert.equal(clampDuration(0), 600);
  assert.equal(clampDuration(Number.NaN), 600);
  assert.equal(clampDuration(-5), 600);
  assert.equal(clampDuration(0.4), 1);
  assert.equal(clampDuration(1800), 1800);
  assert.equal(clampDuration(99999), 3600);
});

void test('remainingSeconds rounds up and never goes below 0', () => {
  assert.equal(remainingSeconds(undefined, 1000), 0);
  assert.equal(remainingSeconds(11_500, 1000), 11);
  assert.equal(remainingSeconds(1000, 5000), 0);
  assert.equal(remainingSeconds(1_000_000, 0), 1000);
  assert.equal(remainingSeconds(10_000_000, 0), 3600);
});

void test('countdownFor finds the countdown that belongs to the switch', () => {
  const schema = [
    entry('switch_1', 'Boolean', 'rw', {}),
    entry('countdown_1', 'Integer', 'rw', { unit: 's', max: 86_400, scale: 0 }),
    entry('countdown_2', 'Integer', 'ro', { unit: 's', max: 86_400, scale: 0 }),
  ];
  assert.deepEqual(countdownFor(schema, 'switch_1'), { code: 'countdown_1', unitSeconds: 1, max: 86_400 });
  assert.equal(countdownFor(schema, 'switch_2'), undefined);
  assert.equal(countdownFor(schema, 'power'), undefined);
});

void test('countdownFor reads minutes and ignores other units and scaled values', () => {
  const minutes = [entry('countdown', 'Integer', 'rw', { unit: 'min', max: 1440, scale: 0 })];
  assert.deepEqual(countdownFor(minutes, 'switch'), { code: 'countdown', unitSeconds: 60, max: 1440 });
  const hours = [entry('countdown', 'Integer', 'rw', { unit: 'h', max: 24, scale: 0 })];
  assert.equal(countdownFor(hours, 'switch'), undefined);
  const scaled = [entry('countdown', 'Integer', 'rw', { unit: 's', max: 86_400, scale: 1 })];
  assert.equal(countdownFor(scaled, 'switch'), undefined);
});

void test('countdownFor uses a single countdown for the single switch even if it is numbered differently', () => {
  const single = [entry('switch', 'Boolean', 'rw', {}), entry('countdown_1', 'Integer', 'rw', { unit: 's', max: 86_400, scale: 0 })];
  assert.deepEqual(countdownFor(single, 'switch'), { code: 'countdown_1', unitSeconds: 1, max: 86_400 });
  const two = [
    entry('switch', 'Boolean', 'rw', {}),
    entry('countdown_1', 'Integer', 'rw', { unit: 's', max: 86_400, scale: 0 }),
    entry('countdown_2', 'Integer', 'rw', { unit: 's', max: 86_400, scale: 0 }),
  ];
  assert.equal(countdownFor(two, 'switch'), undefined);
  const several = [
    entry('switch_1', 'Boolean', 'rw', {}),
    entry('switch_2', 'Boolean', 'rw', {}),
    entry('countdown', 'Integer', 'rw', { unit: 's', max: 86_400, scale: 0 }),
  ];
  assert.equal(countdownFor(several, 'switch_1'), undefined);
});

void test('countdownFor accepts the run time Duration of a pump', () => {
  const pump = [entry('switch', 'Boolean', 'rw', {}), entry('Duration', 'Integer', 'rw', { unit: 's', max: 1800, scale: 0 })];
  assert.deepEqual(countdownFor(pump, 'switch'), { code: 'Duration', unitSeconds: 1, max: 1800 });
  const readOnly = [entry('switch', 'Boolean', 'rw', {}), entry('Duration', 'Integer', 'ro', { unit: 's', max: 1800, scale: 0 })];
  assert.equal(countdownFor(readOnly, 'switch'), undefined);
});

void test('countdownValue converts seconds and refuses what the device cannot count', () => {
  assert.equal(countdownValue({ code: 'countdown_1', unitSeconds: 1, max: 3600 }, 600), 600);
  assert.equal(countdownValue({ code: 'countdown_1', unitSeconds: 60, max: 1440 }, 601), 11);
  assert.equal(countdownValue({ code: 'countdown_1', unitSeconds: 1, max: 300 }, 600), undefined);
});

void test('a stored duration above the longest run time is cut', () => {
  assert.equal(limitStoredDuration(3600, 1800), 1800);
  assert.equal(limitStoredDuration(1800, 1800), 1800);
  assert.equal(limitStoredDuration(600, 1800), 600);
});
