import assert from 'node:assert/strict';
import test from 'node:test';
import { countdownFromModel, describeModel, describeShadow, parseModelDpIds } from './devices.js';

const model = (properties: unknown[], extraService: unknown[] = []): { model: string } => ({
  model: JSON.stringify({ services: [{ properties }, { properties: extraService }] }),
});

const PUMP = [
  { code: 'switch', abilityId: 1, accessMode: 'rw', typeSpec: { type: 'bool' } },
  { code: 'Duration', abilityId: 102, accessMode: 'rw', typeSpec: { type: 'value', max: 1800, min: 20, step: 1 } },
  { code: 'Lefttime', abilityId: 104, accessMode: 'ro', typeSpec: { type: 'value', max: 1800, min: 0 } },
];

void test('describeModel lists code, access mode and range of every property', () => {
  assert.deepEqual(describeModel(model(PUMP)), [
    'switch [rw] {"type":"bool"}',
    'Duration [rw] {"type":"value","max":1800,"min":20,"step":1}',
    'Lefttime [ro] {"type":"value","max":1800,"min":0}',
  ]);
});

void test('describeModel reads the properties of all services and skips broken ones', () => {
  const result = model([{ code: 'a', accessMode: 'rw', typeSpec: { type: 'bool' } }, { abilityId: 3 }, 'text'], [{ code: 'b', accessMode: 'ro', typeSpec: { type: 'bool' } }]);
  assert.deepEqual(describeModel(result), ['a [rw] {"type":"bool"}', 'b [ro] {"type":"bool"}']);
});

void test('describeModel gives nothing for an answer without a usable model', () => {
  assert.deepEqual(describeModel(undefined), []);
  assert.deepEqual(describeModel({ model: 5 }), []);
  assert.deepEqual(describeModel({ model: 'no json' }), []);
  assert.deepEqual(describeModel({ model: '{"services":"x"}' }), []);
});

void test('countdownFromModel takes a writable number property called Duration or countdown', () => {
  const found = countdownFromModel(model(PUMP));
  assert.equal(found?.code, 'Duration');
  assert.equal(found?.mode, 'rw');
  assert.equal(found?.type, 'Integer');
  assert.equal(found?.property['max'], 1800);
  assert.equal(countdownFromModel(model([{ code: 'countdown_1', accessMode: 'rw', typeSpec: { type: 'value', max: 86400 } }]))?.code, 'countdown_1');
});

void test('countdownFromModel ignores read-only, non-number and other properties', () => {
  assert.equal(countdownFromModel(model([{ code: 'Duration', accessMode: 'ro', typeSpec: { type: 'value' } }])), undefined);
  assert.equal(countdownFromModel(model([{ code: 'Duration', accessMode: 'rw', typeSpec: { type: 'enum' } }])), undefined);
  assert.equal(countdownFromModel(model([{ code: 'Interval', accessMode: 'rw', typeSpec: { type: 'value' } }])), undefined);
  assert.equal(countdownFromModel(model([{ code: 'Duration', typeSpec: { type: 'value' } }])), undefined);
  assert.equal(countdownFromModel({ model: 'no json' }), undefined);
  assert.equal(countdownFromModel(undefined), undefined);
});

void test('the readers of the thing model agree on the same text', () => {
  const result = model(PUMP);
  assert.deepEqual([...parseModelDpIds(result).keys()], ['switch', 'Duration', 'Lefttime']);
  assert.equal(describeModel(result).length, 3);
});

void test('describeShadow lists value, number and type of the reported data points', () => {
  assert.deepEqual(describeShadow({ properties: [{ code: 'switch', value: false, dp_id: 1, type: 'bool' }, 'x'] }), ['switch=false (dp 1, bool)']);
  assert.deepEqual(describeShadow(undefined), []);
});
