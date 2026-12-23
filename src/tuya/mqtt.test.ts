import assert from 'node:assert/strict';
import { createCipheriv, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import { connect } from 'mqtt';
import type { MqttClient } from 'mqtt';
import type { Log, TuyaApi } from './api.js';
import { decryptPayload, describeIgnored, parseMessage, TuyaMqtt } from './mqtt.js';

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

test('describes an ignored message without its values', () => {
  const inner = JSON.stringify({ devId: 'secretdevice', status: [{ dpId: 104, value: 'topsecretvalue', t: 1 }] });
  const raw = JSON.stringify({ protocol: 4, t: 1, data: encrypt(inner) });
  const text = describeIgnored(raw, PASSWORD);
  assert.match(text, /protocol 4/);
  assert.match(text, /status entry fields: dpId, value, t/);
  assert.equal(text.includes('secretdevice'), false);
  assert.equal(text.includes('topsecretvalue'), false);
  assert.equal(describeIgnored('not json', PASSWORD), 'not JSON');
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


class FakeMqttClient extends EventEmitter {
  emitOnEnd: Buffer | undefined;
  end(): this {
    if (this.emitOnEnd) this.emit('message', 'topic', this.emitOnEnd);
    return this;
  }
  subscribe(_topic: string, callback: (error?: Error | null) => void): this {
    callback(null);
    return this;
  }
}

test('ignores messages from an MQTT client that has been replaced', async () => {
  const config = {
    url: 'ssl://localhost',
    client_id: 'client',
    username: 'user',
    password: PASSWORD,
    source_topic: { device: 'topic' },
  };
  const cloud = {
    uid: 'user',
    post: async () => ({ success: true, result: config }),
  } as unknown as TuyaApi;
  const clients: FakeMqttClient[] = [];
  const connectClient = (() => {
    const client = new FakeMqttClient();
    clients.push(client);
    return client as unknown as MqttClient;
  }) as unknown as typeof connect;
  const log = { info() {}, warn() {}, error() {}, debug() {} } as unknown as Log;
  const updates: unknown[] = [];
  const mqtt = new TuyaMqtt(cloud, log, update => updates.push(update), connectClient);

  await mqtt.start();
  await mqtt.start();

  const inner = JSON.stringify({ devId: 'dev1', status: [{ code: 'switch_1', value: true, t: 1 }] });
  const payload = Buffer.from(JSON.stringify({ protocol: 4, t: 1, data: encrypt(inner) }));
  clients[0]?.emit('message', 'topic', payload);
  assert.equal(updates.length, 0);

  clients[1]?.emit('message', 'topic', payload);
  assert.equal(updates.length, 1);

  mqtt.stop();
});


void test('ignores a queued MQTT message emitted while an old client is ending', async () => {
  const config = {
    url: 'ssl://localhost',
    client_id: 'client',
    username: 'user',
    password: PASSWORD,
    source_topic: { device: 'topic' },
  };
  const cloud = {
    uid: 'user',
    post: async () => ({ success: true, result: config }),
  } as unknown as TuyaApi;
  const clients: FakeMqttClient[] = [];
  const connectClient = (() => {
    const client = new FakeMqttClient();
    clients.push(client);
    return client as unknown as MqttClient;
  }) as unknown as typeof connect;
  const log = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as unknown as Log;
  const updates: unknown[] = [];
  const mqtt = new TuyaMqtt(cloud, log, update => updates.push(update), connectClient);

  await mqtt.start();
  const inner = JSON.stringify({ devId: 'dev1', status: [{ code: 'switch_1', value: true, t: 1 }] });
  const previous = clients[0];
  assert.ok(previous);
  previous.emitOnEnd = Buffer.from(JSON.stringify({ protocol: 4, t: 1, data: encrypt(inner) }));
  await mqtt.start();

  assert.equal(updates.length, 0);
  mqtt.stop();
});


test('retries later when Tuya returns an incomplete MQTT access configuration', async () => {
  const cloud = {
    uid: 'user',
    post: async () => ({ success: true, result: { source_topic: { device: 'topic' } } }),
  } as unknown as TuyaApi;
  let connections = 0;
  const connectClient = (() => {
    connections += 1;
    return new EventEmitter() as unknown as MqttClient;
  }) as unknown as typeof connect;
  const log = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as unknown as Log;
  const mqtt = new TuyaMqtt(cloud, log, () => {}, connectClient);

  await assert.doesNotReject(mqtt.start());
  assert.equal(connections, 0);
  mqtt.stop();
});


test('ignores invalid timestamp AAD values without throwing', () => {
  assert.equal(decryptPayload(encrypt('hello'), PASSWORD, Number.NaN), 'hello');
  assert.equal(decryptPayload(encrypt('hello'), PASSWORD, Number.POSITIVE_INFINITY), 'hello');
});

test('parses a message with an out-of-range timestamp without throwing', () => {
  const inner = JSON.stringify({ devId: 'dev1', status: [{ code: 'switch_1', value: true }] });
  const raw = `{"protocol":4,"t":1e309,"data":"${encrypt(inner)}"}`;
  assert.deepEqual(parseMessage(raw, PASSWORD), { deviceId: 'dev1', status: [{ code: 'switch_1', value: true }] });
});


test('ignores non-finite numeric datapoint values', () => {
  const inner = '{"devId":"dev1","status":[{"code":"switch_1","value":true},{"code":"cur_power","value":1e309}]}';
  const raw = JSON.stringify({ protocol: 4, t: 1, data: encrypt(inner) });
  assert.deepEqual(parseMessage(raw, PASSWORD), { deviceId: 'dev1', status: [{ code: 'switch_1', value: true }] });
});
