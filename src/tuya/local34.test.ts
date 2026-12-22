import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { decrypt, decryptRaw, encrypt, frame34, hmac, parseFrames34, readPayload34, sessionKey, withoutReturnCode } from './local.js';

const key = Buffer.from('0123456789abcdef', 'utf8');

void test('frame34 and parseFrames34 agree', () => {
  const payload = encrypt(key, Buffer.from('{"dps":{"19":50}}', 'utf8'));
  const bytes = frame34(7, 0x10, payload, key);
  const { packets, rest } = parseFrames34(Buffer.concat([bytes, Buffer.from([1, 2])]), key);
  assert.equal(packets.length, 1);
  assert.equal(packets[0]?.seq, 7);
  assert.equal(packets[0]?.cmd, 0x10);
  assert.equal(packets[0]?.valid, true);
  assert.deepEqual(packets[0]?.payload, payload);
  assert.equal(rest.length, 2);
});

void test('parseFrames34 rejects a wrong key', () => {
  const bytes = frame34(1, 0x08, encrypt(key, Buffer.from('{}', 'utf8')), key);
  const wrong = Buffer.from('fedcba9876543210', 'utf8');
  assert.equal(parseFrames34(bytes, wrong).packets[0]?.valid, false);
  assert.equal(parseFrames34(bytes).packets[0]?.valid, true);
});

void test('parseFrames34 waits for an incomplete frame', () => {
  const bytes = frame34(1, 0x08, encrypt(key, Buffer.from('{}', 'utf8')), key);
  const { packets, rest } = parseFrames34(bytes.subarray(0, bytes.length - 3));
  assert.equal(packets.length, 0);
  assert.equal(rest.length, bytes.length - 3);
});

void test('sessionKey xors the nonces and encrypts them with the local key', () => {
  const a = Buffer.alloc(16, 0x0f);
  const b = Buffer.alloc(16, 0xf0);
  const result = sessionKey(key, a, b);
  assert.equal(result.length, 16);
  assert.deepEqual(decryptRaw(key, result), Buffer.alloc(16, 0xff));
});

void test('readPayload34 reads data with and without return code and version header', () => {
  const session = crypto.randomBytes(16);
  const plain = encrypt(session, Buffer.from('{"dps":{"18":55}}', 'utf8'));
  assert.deepEqual(readPayload34(session, plain), { dps: { 18: 55 } });
  const code = Buffer.alloc(4);
  assert.deepEqual(readPayload34(session, Buffer.concat([code, plain])), { dps: { 18: 55 } });
  const header = Buffer.concat([Buffer.from('3.4', 'latin1'), Buffer.alloc(12), Buffer.from('{"data":{"dps":{"19":3}}}', 'utf8')]);
  assert.deepEqual(readPayload34(session, encrypt(session, header)), { data: { dps: { 19: 3 } } });
  assert.equal(readPayload34(session, Buffer.alloc(16)), undefined);
});

void test('withoutReturnCode removes four bytes only when needed', () => {
  assert.equal(withoutReturnCode(Buffer.alloc(32)).length, 32);
  assert.equal(withoutReturnCode(Buffer.alloc(36)).length, 32);
});

void test('hmac matches the node implementation and decrypt reverses encrypt', () => {
  const data = Buffer.from('hello', 'utf8');
  assert.deepEqual(hmac(key, data), crypto.createHmac('sha256', key).update(data).digest());
  assert.deepEqual(decrypt(key, encrypt(key, data)), data);
});

void test('parseFrames34 resynchronizes after an impossible declared length', () => {
  const malformed = Buffer.alloc(16);
  malformed.writeUInt32BE(0x000055aa, 0);
  malformed.writeUInt32BE(0xffffffff, 12);
  const valid = frame34(9, 0x10, encrypt(key, Buffer.from('{}', 'utf8')), key);
  const { packets } = parseFrames34(Buffer.concat([malformed, valid]), key);
  assert.equal(packets.length, 1);
  assert.equal(packets[0]?.seq, 9);
  assert.equal(packets[0]?.valid, true);
});
