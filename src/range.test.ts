import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { rangeFraction, rangeRawValue } from './range.js';
import type { Range } from './engine/classify.js';

const range: Range = { code: 'position', min: 10, max: 90, divisor: 10 };

describe('rangeFraction', () => {
  it('converts and clamps readings to a fraction', () => {
    assert.equal(rangeFraction(10, range), 0);
    assert.equal(rangeFraction(50, range), 0.5);
    assert.equal(rangeFraction(90, range), 1);
    assert.equal(rangeFraction(-10, range), 0);
    assert.equal(rangeFraction(100, range), 1);
  });

  it('preserves unavailable readings and handles invalid spans', () => {
    assert.equal(rangeFraction(undefined, range), undefined);
    assert.equal(rangeFraction(20, { ...range, max: 10 }), 0);
  });
});

describe('rangeRawValue', () => {
  it('converts fractions into rounded scaled device values', () => {
    assert.equal(rangeRawValue(range, 0), 100);
    assert.equal(rangeRawValue(range, 0.5), 500);
    assert.equal(rangeRawValue(range, 1), 900);
  });

  it('clamps fractions before conversion', () => {
    assert.equal(rangeRawValue(range, -1), 100);
    assert.equal(rangeRawValue(range, 2), 900);
  });
});
