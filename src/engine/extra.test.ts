import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyExtra } from './extra.js';
import type { SchemaEntry, TuyaDevice } from '../tuya/types.js';

function device(category: string, schema: SchemaEntry[]): TuyaDevice {
  return { id: 'id', name: 'Test', category, online: true, productId: 'p', productName: 'P', ownerId: 'o', schema, status: [] };
}

function entry(code: string, type: SchemaEntry['type'], mode: SchemaEntry['mode'], property: Record<string, unknown> = {}): SchemaEntry {
  return { code, type, mode, property };
}

test('detects a thermostat with scaled temperatures and modes', () => {
  const plan = classifyExtra(
    device('wk', [
      entry('switch', 'Boolean', 'rw'),
      entry('temp_set', 'Integer', 'rw', { min: 50, max: 350, scale: 1, step: 5 }),
      entry('temp_current', 'Integer', 'ro', { min: 0, max: 500, scale: 1 }),
      entry('mode', 'Enum', 'rw', { range: ['auto', 'manual'] }),
    ]),
  );
  assert.equal(plan?.kind, 'thermostat');
  assert.equal(plan?.target?.max, 35);
  assert.equal(plan?.target?.divisor, 10);
  assert.equal(plan?.target?.step, 0.5);
  assert.equal(plan?.current?.code, 'temp_current');
  assert.equal(plan?.mode?.heat, 'manual');
  assert.equal(plan?.mode?.auto, 'auto');
});

test('detects a fan with percent speed', () => {
  const plan = classifyExtra(device('fs', [entry('switch', 'Boolean', 'rw'), entry('fan_speed_percent', 'Integer', 'rw', { min: 1, max: 100, scale: 0 })]));
  assert.equal(plan?.kind, 'fan');
  assert.equal(plan?.speed?.percent?.max, 100);
});

test('detects a fan with enum speed and swing', () => {
  const plan = classifyExtra(
    device('fs', [entry('switch', 'Boolean', 'rw'), entry('fan_speed', 'Enum', 'rw', { range: ['1', '2', '3'] }), entry('switch_horizontal', 'Boolean', 'rw')]),
  );
  assert.equal(plan?.kind, 'fan');
  assert.deepEqual(plan?.speed?.steps, ['1', '2', '3']);
  assert.equal(plan?.swing, 'switch_horizontal');
});

test('detects a dehumidifier', () => {
  const plan = classifyExtra(
    device('cs', [entry('switch', 'Boolean', 'rw'), entry('dehumidify_set_value', 'Integer', 'rw', { min: 30, max: 80, scale: 0 }), entry('humidity_indoor', 'Integer', 'ro', { min: 0, max: 100, scale: 0 })]),
  );
  assert.equal(plan?.kind, 'humidifier');
  assert.equal(plan?.dehumidifier, true);
  assert.equal(plan?.current?.code, 'humidity_indoor');
});

test('detects a garage door with contact sensor', () => {
  const plan = classifyExtra(device('ckmkzq', [entry('switch_1', 'Boolean', 'rw'), entry('doorcontact_state', 'Boolean', 'ro')]));
  assert.equal(plan?.kind, 'garage');
  assert.equal(plan?.power, 'switch_1');
  assert.equal(plan?.door, 'doorcontact_state');
});

test('does not detect a garage door without a contact sensor', () => {
  assert.equal(classifyExtra(device('ckmkzq', [entry('switch_1', 'Boolean', 'rw')])), undefined);
});

test('detects an air quality sensor', () => {
  const plan = classifyExtra(device('hjjcy', [entry('pm25_value', 'Integer', 'ro', { scale: 0 }), entry('co2_value', 'Integer', 'ro', { scale: 0 })]));
  assert.equal(plan?.kind, 'air-quality');
  assert.deepEqual(plan?.sensors.map(sensor => sensor.kind), ['pm25', 'co2']);
});

test('leaves a plain switch alone', () => {
  assert.equal(classifyExtra(device('kg', [entry('switch', 'Boolean', 'rw')])), undefined);
});


test('extreme extra-device scales stay finite and non-zero', () => {
  const plan = classifyExtra(device('fs', [
    entry('switch', 'Boolean', 'rw'),
    entry('fan_speed_percent', 'Integer', 'rw', { min: 1, max: 100, scale: -1000 }),
    entry('pm25_value', 'Integer', 'ro', { scale: 1000 }),
  ]));
  assert.equal(plan?.kind, 'fan');
  assert.equal(plan?.speed?.percent?.divisor, 1e-6);
  assert.equal(plan?.sensors[0]?.divisor, 1e6);
  assert.ok(Number.isFinite(plan?.speed?.percent?.step));
});


test('reversed extra-device ranges and zero steps use safe defaults', () => {
  const plan = classifyExtra(device('bad-fan-range', [
    entry('switch', 'Boolean', 'rw'),
    entry('fan_speed_percent', 'Integer', 'rw', { min: 100, max: 0, scale: 0, step: 0 }),
  ]));
  assert.equal(plan?.kind, 'fan');
  assert.equal(plan?.speed?.percent?.min, 0);
  assert.equal(plan?.speed?.percent?.max, 100);
  assert.equal(plan?.speed?.percent?.step, 1);
});
