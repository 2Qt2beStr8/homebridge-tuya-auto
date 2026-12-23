import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { batteryLevelFromState, normalizeBatteryLevel } from './battery.js';

describe('normalizeBatteryLevel', () => {
  it('rounds numeric readings and clamps them to 0–100', () => {
    assert.equal(normalizeBatteryLevel(42.6), 43);
    assert.equal(normalizeBatteryLevel(-4), 0);
    assert.equal(normalizeBatteryLevel(140), 100);
  });

  it('preserves an unavailable reading', () => {
    assert.equal(normalizeBatteryLevel(undefined), undefined);
  });
});

describe('batteryLevelFromState', () => {
  it('maps Tuya battery states to percentages', () => {
    assert.equal(batteryLevelFromState('low'), 10);
    assert.equal(batteryLevelFromState('middle'), 50);
    assert.equal(batteryLevelFromState('high'), 100);
  });

  it('returns undefined for missing or unknown states', () => {
    assert.equal(batteryLevelFromState(undefined), undefined);
    assert.equal(batteryLevelFromState('unknown'), undefined);
  });
});
