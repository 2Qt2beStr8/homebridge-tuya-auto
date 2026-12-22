import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Log } from './api.js';
import { Discovery } from './discovery.js';

test('unwatching a device removes its pending discovery callback', () => {
  const log = {
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    debug: () => undefined,
  } as unknown as Log;
  const discovery = new Discovery(log);
  let first = 0;
  let second = 0;
  const unwatchFirst = discovery.watch('device', () => { first += 1; });
  discovery.watch('device', () => { second += 1; });
  unwatchFirst();

  const payload = Buffer.from(JSON.stringify({ gwId: 'device', ip: '192.168.1.20' }));
  const message = Buffer.alloc(16 + payload.length + 8);
  message.writeUInt32BE(0x000055aa, 0);
  payload.copy(message, 16);
  const target = discovery as unknown as { handle: (packet: Buffer) => void };
  target.handle(message);

  assert.equal(first, 0);
  assert.equal(second, 1);
  discovery.stop();
});


test('forgets the remembered IP of a device removed from Tuya', () => {
  const log = {
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    debug: () => undefined,
  } as unknown as Log;
  const discovery = new Discovery(log);
  const target = discovery as unknown as { handle: (packet: Buffer) => void };
  const packet = (ip: string): Buffer => {
    const payload = Buffer.from(JSON.stringify({ gwId: 'device', ip }));
    const message = Buffer.alloc(16 + payload.length + 8);
    message.writeUInt32BE(0x000055aa, 0);
    payload.copy(message, 16);
    return message;
  };

  target.handle(packet('192.168.1.20'));
  discovery.forgetMissing(new Set());
  let found: string | undefined;
  discovery.watch('device', ip => { found = ip; });
  assert.equal(found, undefined);

  target.handle(packet('192.168.1.21'));
  assert.equal(found, '192.168.1.21');
  discovery.stop();
});
