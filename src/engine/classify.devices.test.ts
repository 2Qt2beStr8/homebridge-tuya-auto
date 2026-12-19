import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify } from './classify.js';
import type { SchemaEntry, TuyaDevice } from '../tuya/types.js';

function device(category: string, schema: SchemaEntry[]): TuyaDevice {
  return { id: 'id', name: 'Test', category, online: true, productId: 'p', productName: 'P', ownerId: 'o', schema, status: [] };
}

function entry(code: string, type: SchemaEntry['type'], mode: SchemaEntry['mode'], property: Record<string, unknown> = {}): SchemaEntry {
  return { code, type, mode, property };
}

test('detects a dimmable colour light', () => {
  const result = classify(
    device('dj', [
      entry('switch_led', 'Boolean', 'rw'),
      entry('bright_value_v2', 'Integer', 'rw', { min: 10, max: 1000, scale: 0 }),
      entry('colour_data_v2', 'Json', 'rw'),
      entry('work_mode', 'Enum', 'rw', { range: ['white', 'colour'] }),
    ]),
  );
  assert.equal(result.kind, 'light');
  const light = result.capabilities.find(c => c.kind === 'light');
  assert.ok(light && light.kind === 'light');
  assert.equal(light.brightness?.max, 1000);
  assert.equal(light.color?.max, 1000);
});

test('detects a door contact sensor', () => {
  const result = classify(device('mcs', [entry('doorcontact_state', 'Boolean', 'ro'), entry('battery_state', 'Enum', 'ro', { range: ['low', 'middle', 'high'] })]));
  assert.equal(result.kind, 'sensor');
  const contact = result.capabilities.find(c => c.kind === 'contact');
  assert.deepEqual(contact && 'activeValues' in contact ? contact.activeValues : [], [true]);
});

test('detects a motion sensor with enum values', () => {
  const result = classify(device('pir', [entry('pir', 'Enum', 'ro', { range: ['pir', 'none'] })]));
  assert.equal(result.kind, 'sensor');
  const motion = result.capabilities.find(c => c.kind === 'motion');
  assert.deepEqual(motion && 'activeValues' in motion ? motion.activeValues : [], ['pir']);
});

test('detects a curtain with percent control', () => {
  const result = classify(
    device('cl', [
      entry('control', 'Enum', 'rw', { range: ['open', 'stop', 'close'] }),
      entry('percent_control', 'Integer', 'rw', { min: 0, max: 100, scale: 0 }),
    ]),
  );
  assert.equal(result.kind, 'cover');
});
