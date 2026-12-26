import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import type net from 'node:net';
import { LocalLink, decrypt, decryptRaw, encrypt, encryptRaw, frame34, hmac, parseFrames34, readPayload34, sessionKey, withoutReturnCode } from './local.js';
import type { Log } from './api.js';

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

/** A link with protocol 3.4 to a simulated device that uses deviceKey. */
function link34(deviceKey: Buffer): { link: LocalLink; socket: EventEmitter; values: unknown[]; reasons: string[]; session: () => Buffer } {
  const own = Buffer.from('107849d94b35efcd', 'utf8');
  const remoteNonce = Buffer.from('fedcba9876543210', 'utf8');
  const values: unknown[] = [];
  const reasons: string[] = [];
  let session: Buffer = own;
  const socket = Object.assign(new EventEmitter(), {
    destroyed: false,
    setNoDelay() {},
    setKeepAlive() {},
    setTimeout() {},
    end() {},
    destroy() { socket.destroyed = true; },
    write(bytes: Buffer) {
      const packet = parseFrames34(bytes).packets[0];
      if (packet?.cmd === 0x03) {
        const localNonce = decrypt(own, packet.payload);
        session = sessionKey(own, localNonce, remoteNonce);
        const answer = Buffer.concat([remoteNonce, hmac(own, localNonce)]);
        queueMicrotask(() => socket.emit('data', frame34(1, 0x04, encryptRaw(own, answer), deviceKey)));
      }
      return true;
    },
  });
  const link = new LocalLink(
    { deviceId: 'd', name: 'D', ip: '127.0.0.1', key: own.toString('utf8') },
    { info() {}, warn() {}, error() {}, debug() {} } as unknown as Log,
    status => { values.push(status); },
    (() => socket as unknown as net.Socket),
  );
  const inner = link as unknown as { version: string; fail: (reason: string) => void };
  inner.version = '3.4';
  const fail = inner.fail.bind(link);
  inner.fail = reason => { reasons.push(reason); fail(reason); };
  link.start();
  socket.emit('connect');
  return { link, socket, values, reasons, session: () => session };
}

const answer34 = Buffer.from(JSON.stringify({ dps: { '1': true } }), 'utf8');
const soon = (): Promise<void> => new Promise(done => setImmediate(done));

void test('protocol 3.4: a signed answer is accepted, one with a wrong signature is not', async () => {
  const { link, socket, values, reasons, session } = link34(Buffer.from('107849d94b35efcd', 'utf8'));
  await soon();
  assert.deepEqual(reasons, []);
  socket.emit('data', frame34(2, 0x10, encrypt(session(), answer34), session()));
  assert.equal(link.connected, true);
  const before = values.length;
  assert.ok(before > 0);
  const forged = Buffer.from(JSON.stringify({ dps: { '1': false } }), 'utf8');
  socket.emit('data', frame34(3, 0x08, encrypt(session(), forged), Buffer.from('0000000000000000', 'utf8')));
  assert.equal(values.length, before);
  assert.equal(link.connected, true);
  link.stop();
});

void test('protocol 3.4: a handshake answer with a wrong signature fails at once', async () => {
  const { link, reasons } = link34(Buffer.from('0000000000000000', 'utf8'));
  await soon();
  assert.match(reasons[0] ?? '', /Wrong local key/);
  link.stop();
});
