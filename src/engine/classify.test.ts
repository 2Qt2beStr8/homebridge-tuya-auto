import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, convert, summarize } from './classify.js';
import type { Capability, Classification } from './classify.js';
import type { SchemaEntry, SchemaMode, SchemaType, TuyaDevice } from '../tuya/types.js';

function entry(code: string, type: SchemaType, mode: SchemaMode, property: Record<string, unknown> = {}): SchemaEntry {
  return { code, type, mode, property };
}

function int(code: string, mode: SchemaMode, scale: number, min: number, max: number, unit = ''): SchemaEntry {
  return entry(code, 'Integer', mode, { min, max, scale, step: 1, unit });
}

function device(name: string, category: string, schema: SchemaEntry[]): TuyaDevice {
  return { id: `device-${name}`, name, category, online: true, productId: 'product', productName: 'product', ownerId: 'home', schema, status: [] };
}

function pick<K extends Capability['kind']>(c: Classification, kind: K): Extract<Capability, { kind: K }> | undefined {
  return c.capabilities.find((x): x is Extract<Capability, { kind: K }> => x.kind === kind);
}

const battery = entry('battery_state', 'Enum', 'ro', { range: ['low', 'middle', 'high'] });
const unitConvert = entry('temp_unit_convert', 'Enum', 'rw', { range: ['c', 'f'] });

const socket = (): TuyaDevice => device('socket', 'cz', [
  entry('switch_1', 'Boolean', 'rw'),
  int('countdown_1', 'rw', 0, 0, 86400, 's'),
  int('add_ele', 'ro', 3, 0, 50000, 'kwh'),
  int('cur_current', 'ro', 0, 0, 30000, 'mA'),
  int('cur_power', 'ro', 1, 0, 50000, 'W'),
  int('cur_voltage', 'ro', 1, 0, 5000, 'V'),
  int('voltage_coe', 'ro', 0, 0, 1000000),
  int('electric_coe', 'ro', 0, 0, 1000000),
  int('power_coe', 'ro', 0, 0, 1000000),
  int('electricity_coe', 'ro', 0, 0, 1000000),
  entry('fault', 'Bitmap', 'ro', { label: ['ov_cr', 'ov_vol'] }),
]);

const sensorTdq = (): TuyaDevice => device('tdq-sensor', 'tdq', [
  battery,
  int('humidity_value', 'ro', 0, 0, 100, '%'),
  int('temp_current', 'ro', 1, -200, 600, 'C'),
  unitConvert,
]);

const sensorWsdcg = (): TuyaDevice => device('wsdcg-sensor', 'wsdcg', [
  battery,
  unitConvert,
  int('va_humidity', 'ro', 0, 0, 99, '%'),
  int('va_temperature', 'ro', 1, -200, 600, 'C'),
]);

const sensorFridge = (): TuyaDevice => device('fridge-sensor', 'tdq', [
  battery,
  int('humidity_value', 'ro', 0, 0, 100, '%'),
  int('temp_current', 'ro', 1, -200, 600, 'C'),
]);

test('smart socket with energy metering is an outlet', () => {
  const result = classify(socket());
  assert.equal(result.kind, 'outlet');
  assert.deepEqual(result.unhandled, []);
  assert.equal(pick(result, 'switch')?.code, 'switch_1');
  assert.equal(pick(result, 'power')?.divisor, 10);
  assert.equal(pick(result, 'voltage')?.divisor, 10);
  assert.equal(pick(result, 'current')?.divisor, 1000);
  assert.equal(pick(result, 'energy')?.divisor, 1000);
  assert.ok(pick(result, 'fault'));
});

test('sensor with va_* codes is a climate sensor', () => {
  const result = classify(sensorWsdcg());
  assert.equal(result.kind, 'climate-sensor');
  assert.deepEqual(result.unhandled, []);
  const temperature = pick(result, 'temperature');
  assert.equal(temperature?.code, 'va_temperature');
  assert.equal(temperature?.divisor, 10);
  assert.equal(temperature?.min, -20);
  assert.equal(temperature?.max, 60);
  assert.equal(pick(result, 'humidity')?.code, 'va_humidity');
  assert.deepEqual(pick(result, 'battery-state')?.lowValues, ['low']);
});

test('tdq sensor is detected without any override', () => {
  const result = classify(sensorTdq());
  assert.equal(result.kind, 'climate-sensor');
  assert.deepEqual(result.unhandled, []);
  assert.equal(pick(result, 'temperature')?.code, 'temp_current');
  assert.equal(pick(result, 'humidity')?.code, 'humidity_value');
});

test('sensor without unit conversion code is detected', () => {
  const result = classify(sensorFridge());
  assert.equal(result.kind, 'climate-sensor');
  assert.deepEqual(result.unhandled, []);
});

test('unknown device is unsupported and reports its codes', () => {
  const result = classify(device('unknown', 'zz', [entry('foo', 'String', 'rw')]));
  assert.equal(result.kind, 'unsupported');
  assert.deepEqual(result.unhandled, ['foo']);
  assert.equal(summarize(result), 'no known capabilities');
});

test('read-only switch does not make an outlet', () => {
  const result = classify(device('ro-switch', 'cz', [entry('switch_1', 'Boolean', 'ro')]));
  assert.equal(result.kind, 'unsupported');
});

test('values are converted with the divisor from the schema', () => {
  assert.equal(convert(186, 10), 18.6);
  assert.equal(convert(2286, 10), 228.6);
  assert.equal(convert(31, 10), 3.1);
  assert.equal(convert(195, 1000), 0.195);
  assert.equal(convert(12, 1000), 0.012);
});

test('summary lists kinds and codes', () => {
  assert.equal(summarize(classify(sensorTdq())), 'temperature(temp_current), humidity(humidity_value), battery-state(battery_state)');
});
