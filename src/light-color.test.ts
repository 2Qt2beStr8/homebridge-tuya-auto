import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseHsv } from './light-color.js';

describe('parseHsv', () => {
  it('parses a complete Tuya HSV value', () => {
    assert.deepEqual(parseHsv('{"h":180,"s":500,"v":1000}'), { h: 180, s: 500, v: 1000 });
  });

  it('returns undefined for missing, malformed, or incomplete values', () => {
    assert.equal(parseHsv(undefined), undefined);
    assert.equal(parseHsv('not-json'), undefined);
    assert.equal(parseHsv('null'), undefined);
    assert.equal(parseHsv('{"h":180,"s":500}'), undefined);
    assert.equal(parseHsv('{"h":"180","s":500,"v":1000}'), undefined);
  });

  it('preserves numeric values without silently clamping them', () => {
    assert.deepEqual(parseHsv('{"h":720,"s":1200,"v":-1}'), { h: 720, s: 1200, v: -1 });
  });
});
