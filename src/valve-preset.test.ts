import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withoutPresetRunTime } from './valve.js';

void test('the run time called Duration is removed from the schema', () => {
  const schema = [{ code: 'switch' }, { code: 'Duration' }, { code: 'Interval' }];
  assert.deepEqual(withoutPresetRunTime(schema), [{ code: 'switch' }, { code: 'Interval' }]);
});

void test('a countdown of the device stays in the schema', () => {
  const schema = [{ code: 'switch_1' }, { code: 'countdown_1' }];
  assert.deepEqual(withoutPresetRunTime(schema), schema);
});
