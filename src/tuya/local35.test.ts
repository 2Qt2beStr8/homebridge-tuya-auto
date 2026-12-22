import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { frame35, parseFrames35, readPayload35, sessionKey35 } from './local.js';

const key = Buffer.from('0123456789abcdef', 'utf8');

void test('frame35 and parseFrames35 agree', () => {
  const payload = Buffer.from('{"dps":{"19":50}}', 'utf8');
  const bytes = frame35(9, 0x10, payload, key);
  const { packets, rest } = parseFrames35(Buffer.concat([bytes, Buffer.from([1, 2])]), key);
  assert.equal(packets.length, 1);
  assert.equal(packets[0]?.seq, 9);
  assert.equal(packets[0]?.cmd, 0x10);
  assert.equal(packets[0]?.valid, true);
  assert.deepEqual(packets[0]?.payload, payload);
  assert.equal(rest.length, 2);
});

void test('parseFrames35 marks a wrong key or a changed header as invalid', () => {
  const bytes = frame35(1, 0x08, Buffer.from('{}', 'utf8'), key);
  const wrong = Buffer.from('fedcba9876543210', 'utf8');
  assert.equal(parseFrames35(bytes, wrong).packets[0]?.valid, false);
  const changed = Buffer.from(bytes);
  changed[9] = (changed[9] ?? 0) ^ 1;
  assert.equal(parseFrames35(changed, key).packets[0]?.valid, false);
});

void test('parseFrames35 waits for an incomplete frame', () => {
  const bytes = frame35(1, 0x08, Buffer.from('{}', 'utf8'), key);
  const { packets, rest } = parseFrames35(bytes.subarray(0, bytes.length - 3), key);
  assert.equal(packets.length, 0);
  assert.equal(rest.length, bytes.length - 3);
});

void test('parseFrames35 skips bytes before the prefix', () => {
  const bytes = frame35(2, 0x04, Buffer.from('abc', 'utf8'), key);
  const { packets } = parseFrames35(Buffer.concat([Buffer.from([9, 9, 9]), bytes]), key);
  assert.equal(packets.length, 1);
  assert.equal(packets[0]?.cmd, 0x04);
});

void test('sessionKey35 encrypts the mixed nonces with GCM and the first 12 bytes of the local nonce', () => {
  const local = Buffer.from('0123456789abcdef', 'utf8');
  const remote = Buffer.alloc(16, 0x11);
  const mixed = Buffer.alloc(16);
  for (let i = 0; i < 16; i += 1) {
    mixed[i] = (local[i] ?? 0) ^ (remote[i] ?? 0);
  }
  const cipher = crypto.createCipheriv('aes-128-gcm', key, local.subarray(0, 12));
  const expected = Buffer.concat([cipher.update(mixed), cipher.final()]);
  const result = sessionKey35(key, local, remote);
  assert.equal(result.length, 16);
  assert.deepEqual(result, expected);
});

void test('readPayload35 skips a return code and a version header', () => {
  const text = Buffer.from('{"data":{"dps":{"18":55}}}', 'utf8');
  const plain = Buffer.concat([Buffer.alloc(4), Buffer.from('3.5', 'latin1'), Buffer.alloc(12), text]);
  assert.deepEqual(readPayload35(plain), { data: { dps: { 18: 55 } } });
  assert.deepEqual(readPayload35(text), { data: { dps: { 18: 55 } } });
  assert.equal(readPayload35(Buffer.alloc(8)), undefined);
  assert.equal(readPayload35(Buffer.from('{broken', 'utf8')), undefined);
});

void test('parseFrames35 resynchronizes after an impossible declared length', () => {
  const malformed = Buffer.alloc(18);
  malformed.writeUInt32BE(0x00006699, 0);
  malformed.writeUInt32BE(0xffffffff, 14);
  const valid = frame35(9, 0x10, Buffer.from('{}', 'utf8'), key);
  const { packets } = parseFrames35(Buffer.concat([malformed, valid]), key);
  assert.equal(packets.length, 1);
  assert.equal(packets[0]?.seq, 9);
  assert.equal(packets[0]?.valid, true);
});
