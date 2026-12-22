import assert from 'node:assert/strict';
import { createCipheriv, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import { connect } from 'mqtt';
import type { MqttClient } from 'mqtt';
import type { Log, TuyaApi } from './api.js';
import { decryptPayload, parseMessage, TuyaMqtt } from './mqtt.js';

const PASSWORD = 'abcdefghKEY0123456789xyz';

function encrypt(plain: string, aad?: Buffer): string {
  const key = Buffer.from(PASSWORD.slice(8, 24), 'utf8');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-128-gcm', key, iv);
  if (aad) {
    cipher.setAAD(aad);
  }
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(iv.length, 0);
  return Buffer.concat([length, iv, body, cipher.getAuthTag()]).toString('base64');
}

test('decrypts GCM payloads without additional data', () => {
  assert.equal(decryptPayload(encrypt('hello'), PASSWORD, 1_700_000_000_000), 'hello');
});

test('decrypts GCM payloads with the timestamp as additional data', () => {
  const t = 1_700_000_000_000;
  assert.equal(decryptPayload(encrypt('hello', Buffer.from(String(t))), PASSWORD, t), 'hello');
});

test('rejects payloads encrypted with another key', () => {
  assert.equal(decryptPayload(encrypt('hello'), 'zzzzzzzzOTHERKEY0123456789', 1), undefined);
});

test('parses a status report', () => {
  const inner = JSON.stringify({ devId: 'dev1', status: [{ code: 'switch_1', value: true, t: 1 }] });
  const raw = JSON.stringify({ protocol: 4, t: 1, data: encrypt(inner) });
  assert.deepEqual(parseMessage(raw, PASSWORD), { deviceId: 'dev1', status: [{ code: 'switch_1', value: true }] });
});

test('parses an offline message', () => {
  const inner = JSON.stringify({ devId: 'dev1', bizCode: 'offline', bizData: { time: 1 } });
  const raw = JSON.stringify({ protocol: 20, t: 1, data: encrypt(inner) });
  assert.deepEqual(parseMessage(raw, PASSWORD), { deviceId: 'dev1', online: false });
});

test('ignores garbage', () => {
  assert.equal(parseMessage('not json', PASSWORD), undefined);
});


test('does not open MQTT after shutdown while access config is pending', async () => {
  let resolve!: (value: { success: true; result: { url: string; client_id: string; username: string; password: string; source_topic: { device: string } } }) => void;
  const pending = new Promise<{ success: true; result: { url: string; client_id: string; username: string; password: string; source_topic: { device: string } } }>(r => {
    resolve = r;
  });
  const cloud = {
    uid: 'user',
    post: () => pending,
  } as unknown as TuyaApi;
  let connections = 0;
  const connectClient = (() => {
    connections += 1;
    return new EventEmitter() as unknown as MqttClient;
  }) as unknown as typeof connect;
  const log = { info() {}, warn() {}, error() {}, debug() {} } as unknown as Log;
  const mqtt = new TuyaMqtt(cloud, log, () => {}, connectClient);
  const starting = mqtt.start();
  mqtt.stop();
  resolve({
    success: true,
    result: {
      url: 'ssl://localhost',
      client_id: 'client',
      username: 'user',
      password: PASSWORD,
      source_topic: { device: 'topic' },
    },
  });
  await starting;
  assert.equal(connections, 0);
});
