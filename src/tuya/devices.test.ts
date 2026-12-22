import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSchema } from './devices.js';

test('schema merges status and functions into one entry per code', () => {
  const schema = buildSchema({
    status: [
      { code: 'switch_1', type: 'Boolean', values: '{}' },
      { code: 'cur_power', type: 'Integer', values: '{"unit":"W","min":0,"max":50000,"scale":1,"step":1}' },
    ],
    functions: [{ code: 'switch_1', type: 'Boolean', values: '{}' }],
  });
  assert.deepEqual(schema.map(s => [s.code, s.mode]), [['cur_power', 'ro'], ['switch_1', 'rw']]);
  assert.equal(schema[0]?.property['scale'], 1);
});

test('write-only codes are kept', () => {
  const schema = buildSchema({ functions: [{ code: 'switch_led', type: 'Boolean', values: '{}' }] });
  assert.deepEqual(schema.map(s => [s.code, s.mode]), [['switch_led', 'wo']]);
});

test('invalid values JSON becomes an empty property object', () => {
  const schema = buildSchema({ status: [{ code: 'x', type: 'String', values: 'not json' }] });
  assert.deepEqual(schema[0]?.property, {});
});


test('malformed schema collections and entries are ignored safely', () => {
  assert.deepEqual(buildSchema({ status: 'not an array' } as unknown as Parameters<typeof buildSchema>[0]), []);
  assert.deepEqual(
    buildSchema({
      status: [null, { code: 'missing-type' }, { code: 'switch', type: 'Boolean', values: '{}' }],
      functions: {},
    } as unknown as Parameters<typeof buildSchema>[0]).map(entry => entry.code),
    ['switch'],
  );
  assert.deepEqual(buildSchema(null as unknown as Parameters<typeof buildSchema>[0]), []);
});
