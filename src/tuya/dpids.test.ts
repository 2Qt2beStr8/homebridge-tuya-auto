import assert from 'node:assert/strict';
import test from 'node:test';
import { parseModelDpIds, parseShadowDpIds } from './devices.js';
import { UDP_KEY, parseBroadcast } from './discovery.js';
import { dpCodes, encrypt, frame, frame35, measureIds, resolveDpIds, versionHeader } from './local.js';

const ANNOUNCEMENT = JSON.stringify({ ip: '192.168.178.31', gwId: 'abc123', version: '3.3' });

void test('resolveDpIds uses the usual numbers when Tuya tells none', () => {
  const result = resolveDpIds(['switch_1', 'cur_power', 'foo']);
  assert.deepEqual([...result], [
    ['switch_1', 1],
    ['cur_power', 19],
  ]);
});

void test('resolveDpIds uses only the numbers from Tuya when it tells them', () => {
  const ids = new Map([
    ['switch', 1],
    ['countdown', 9],
  ]);
  assert.deepEqual([...resolveDpIds(['switch', 'countdown', 'cur_power'], ids)], [
    ['switch', 1],
    ['countdown', 9],
  ]);
});

void test('dpCodes turns numbers into codes', () => {
  assert.deepEqual([...dpCodes(['switch'], new Map([['switch', 7]]))], [['7', 'switch']]);
  assert.equal(dpCodes(['cur_power']).get('19'), 'cur_power');
});

void test('measureIds lists current, power and voltage in this order', () => {
  const ids = new Map([
    ['cur_voltage', 7],
    ['cur_power', 6],
    ['cur_current', 5],
    ['switch', 1],
  ]);
  assert.deepEqual(measureIds(ids), [5, 6, 7]);
  assert.deepEqual(measureIds(new Map([['switch', 1]])), []);
});

void test('parseShadowDpIds reads code and dp_id', () => {
  const result = { properties: [{ code: 'switch', dp_id: 1 }, { code: 'countdown', dp_id: 11 }, { code: 'broken' }] };
  assert.deepEqual([...parseShadowDpIds(result)], [
    ['switch', 1],
    ['countdown', 11],
  ]);
  assert.equal(parseShadowDpIds(undefined).size, 0);
});

void test('parseModelDpIds reads the properties of the model text', () => {
  const model = JSON.stringify({ services: [{ properties: [{ code: 'switch_1', abilityId: 1 }, { code: 'cur_power', abilityId: 19 }] }] });
  assert.deepEqual([...parseModelDpIds({ model })], [
    ['switch_1', 1],
    ['cur_power', 19],
  ]);
  assert.equal(parseModelDpIds({ model: 'no json' }).size, 0);
});

void test('versionHeader is the version and 12 zero bytes', () => {
  const header = versionHeader('3.4');
  assert.equal(header.length, 15);
  assert.equal(header.subarray(0, 3).toString('latin1'), '3.4');
  assert.equal(header.subarray(3).every(byte => byte === 0), true);
});

void test('parseBroadcast reads an encrypted announcement in the 3.3 format', () => {
  const payload = Buffer.concat([Buffer.alloc(4), encrypt(UDP_KEY, Buffer.from(ANNOUNCEMENT, 'utf8'))]);
  assert.deepEqual(parseBroadcast(frame(0, 0x13, payload)), { id: 'abc123', ip: '192.168.178.31' });
});

void test('parseBroadcast reads an announcement in the 3.5 format', () => {
  const payload = Buffer.concat([Buffer.alloc(4), Buffer.from(ANNOUNCEMENT, 'utf8')]);
  assert.deepEqual(parseBroadcast(frame35(1, 0x13, payload, UDP_KEY)), { id: 'abc123', ip: '192.168.178.31' });
});

void test('parseBroadcast ignores other data and wrong addresses', () => {
  assert.equal(parseBroadcast(Buffer.from('hello world, this is not a tuya message')), undefined);
  const wrong = JSON.stringify({ ip: 'not an ip', gwId: 'abc123' });
  const payload = Buffer.concat([Buffer.alloc(4), encrypt(UDP_KEY, Buffer.from(wrong, 'utf8'))]);
  assert.equal(parseBroadcast(frame(0, 0x13, payload)), undefined);
});
