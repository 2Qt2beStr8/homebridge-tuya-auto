import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { effectiveReading, isNewReading, isSwitchedOff } from './readings.js';

describe('effectiveReading', () => {
  it('shows 0 for power and current while switched off', () => {
    assert.equal(effectiveReading('power', 4.7, true), 0);
    assert.equal(effectiveReading('current', 0.044, true), 0);
    assert.equal(effectiveReading('power', undefined, true), 0);
  });

  it('keeps the reported voltage while switched off', () => {
    assert.equal(effectiveReading('voltage', 228.4, true), 228.4);
    assert.equal(effectiveReading('voltage', undefined, true), undefined);
  });

  it('keeps reported values while switched on', () => {
    assert.equal(effectiveReading('power', 4.7, false), 4.7);
    assert.equal(effectiveReading('current', undefined, false), undefined);
  });
});

describe('isSwitchedOff', () => {
  it('is true only when every switch is known to be off', () => {
    assert.equal(isSwitchedOff([false]), true);
    assert.equal(isSwitchedOff([false, false]), true);
    assert.equal(isSwitchedOff([false, true]), false);
    assert.equal(isSwitchedOff([false, undefined]), false);
    assert.equal(isSwitchedOff([]), false);
  });
});

describe('isNewReading', () => {
  it('is new when the value differs from the old one', () => {
    assert.equal(isNewReading(0, 1500), true);
    assert.equal(isNewReading(undefined, 12), true);
  });

  it('is not new while the value is unchanged or missing', () => {
    assert.equal(isNewReading(0, 0), false);
    assert.equal(isNewReading(31, 31), false);
    assert.equal(isNewReading(undefined, undefined), false);
    assert.equal(isNewReading(31, undefined), false);
  });
});
