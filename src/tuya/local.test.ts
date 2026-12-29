import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type net from 'node:net';
import type { Log } from './api.js';
import type { SchemaEntry } from './types.js';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { crc32, dpCodes, dpsOf, encrypt, frame, LocalLink, localCodes, localKeyValid, overlayStatus, parseFrames, readPayload, toStatus, versionHeader } from './local.js';
import type { FoundProtocol } from './local.js';

const key = Buffer.from('107849d94b35efcd', 'utf8');

test('crc32 matches the standard check value', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
});

test('a frame can be parsed again and keeps its checksum', () => {
  const payload = Buffer.from('hello');
  const { packets, rest } = parseFrames(Buffer.concat([frame(7, 10, payload), Buffer.from([1, 2])]));
  assert.equal(packets.length, 1);
  assert.equal(packets[0]?.seq, 7);
  assert.equal(packets[0]?.cmd, 10);
  assert.equal(packets[0]?.valid, true);
  assert.deepEqual(packets[0]?.payload, payload);
  assert.equal(rest.length, 2);
});

test('a damaged frame is marked invalid', () => {
  const damaged = frame(1, 10, Buffer.from('abc'));
  damaged[17] = (damaged[17] ?? 0) ^ 0xff;
  assert.equal(parseFrames(damaged).packets[0]?.valid, false);
});

test('payloads with return code and with version header are read', () => {
  const json = Buffer.from(JSON.stringify({ dps: { '1': true, '19': 49 } }), 'utf8');
  const withCode = Buffer.concat([Buffer.alloc(4), encrypt(key, json)]);
  const withHeader = Buffer.concat([Buffer.from('3.3'), Buffer.alloc(12), encrypt(key, json)]);
  assert.deepEqual(dpsOf(readPayload(key, withCode) ?? {}), { '1': true, '19': 49 });
  assert.deepEqual(dpsOf(readPayload(key, withHeader) ?? {}), { '1': true, '19': 49 });
});

test('a wrong key gives no result', () => {
  const json = Buffer.from(JSON.stringify({ dps: { '1': true } }), 'utf8');
  const other = Buffer.from('0000000000000000', 'utf8');
  assert.equal(readPayload(other, Buffer.concat([Buffer.alloc(4), encrypt(key, json)])), undefined);
});

test('data points are mapped to codes of the schema', () => {
  const codes = dpCodes(['switch_1', 'cur_power', 'cur_voltage', 'cur_current', 'unknown_code']);
  const status = toStatus({ '1': true, '18': 54, '19': 49, '20': 2296, '99': 5 }, codes);
  assert.deepEqual(status, [
    { code: 'switch_1', value: true },
    { code: 'cur_current', value: 54 },
    { code: 'cur_power', value: 49 },
    { code: 'cur_voltage', value: 2296 },
  ]);
});

test('local values replace cloud values', () => {
  const merged = overlayStatus(
    [
      { code: 'cur_power', value: 0 },
      { code: 'switch_1', value: true },
    ],
    new Map([['cur_power', { code: 'cur_power', value: 49 }]]),
  );
  assert.deepEqual(merged, [
    { code: 'cur_power', value: 49 },
    { code: 'switch_1', value: true },
  ]);
});

test('a local key needs 16 characters', () => {
  assert.equal(localKeyValid('107849d94b35efcd'), true);
  assert.equal(localKeyValid('short'), false);
});


class FakeSocket extends EventEmitter {
  destroyed = false;

  setNoDelay(): this { return this; }
  setKeepAlive(): this { return this; }
  setTimeout(): this { return this; }
  write(): boolean { return true; }
  destroy(): this {
    this.destroyed = true;
    return this;
  }
}

test('a delayed close from the previous socket cannot reset a restarted connection', () => {
  const sockets: FakeSocket[] = [];
  const link = new LocalLink(
    { deviceId: 'device', name: 'Device', ip: '127.0.0.1', key: key.toString('utf8'), measure: [] },
    { info: () => undefined, warn: () => undefined, debug: () => undefined, error: () => undefined } as unknown as Log,
    () => {},
    (() => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as unknown as net.Socket;
    }),
  );

  link.start();
  const previous = sockets[0];
  assert.ok(previous);
  link.stop();

  link.start();
  const current = sockets[1];
  assert.ok(current);
  current.emit('connect');
  const json = Buffer.from(JSON.stringify({ dps: { '1': true } }), 'utf8');
  current.emit('data', frame(1, 0x0a, Buffer.concat([versionHeader('3.3'), encrypt(key, json)])));
  assert.equal(link.connected, true);

  previous.emit('close');
  assert.equal(link.connected, true);

  link.stop();
});


test('resynchronizes after a frame with an impossible payload length', () => {
  const malformed = Buffer.alloc(16);
  malformed.writeUInt32BE(0x000055aa, 0);
  malformed.writeUInt32BE(7, 12);
  const valid = frame(8, 10, Buffer.from('ok'));
  const { packets } = parseFrames(Buffer.concat([malformed, valid]));
  assert.equal(packets.length, 1);
  assert.equal(packets[0]?.seq, 8);
  assert.equal(packets[0]?.valid, true);
});


test('a frame with a damaged end marker is invalid', () => {
  const damaged = frame(2, 10, Buffer.from('abc'));
  damaged[damaged.length - 1] = (damaged[damaged.length - 1] ?? 0) ^ 0xff;
  assert.equal(parseFrames(damaged).packets[0]?.valid, false);
});

test('resynchronizes after a frame declares an impossible length', () => {
  const malformed = Buffer.alloc(16);
  malformed.writeUInt32BE(0x000055aa, 0);
  malformed.writeUInt32BE(0xffffffff, 12);
  const valid = frame(9, 10, Buffer.from('ok'));
  const { packets } = parseFrames(Buffer.concat([malformed, valid]));
  assert.equal(packets.length, 1);
  assert.equal(packets[0]?.seq, 9);
  assert.equal(packets[0]?.valid, true);
});


test('moveTo reconnects to a new IP address, ignores the same address and limits repeated moves', () => {
  const hosts: string[] = [];
  const sockets: FakeSocket[] = [];
  const link = new LocalLink(
    { deviceId: 'device', name: 'Device', ip: '192.168.1.20', key: key.toString('utf8'), measure: [] },
    { info: () => undefined, warn: () => undefined, debug: () => undefined, error: () => undefined } as unknown as Log,
    () => {},
    ((options: net.NetConnectOpts) => {
      hosts.push((options as { host: string }).host);
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as unknown as net.Socket;
    }),
  );

  link.start();
  assert.deepEqual(hosts, ['192.168.1.20']);
  assert.equal(link.moveTo('192.168.1.20'), false);

  assert.equal(link.moveTo('192.168.1.99'), true);
  assert.deepEqual(hosts, ['192.168.1.20', '192.168.1.99']);
  assert.equal(sockets[0]?.destroyed, true);

  assert.equal(link.moveTo('192.168.1.77'), false);
  assert.deepEqual(hosts, ['192.168.1.20', '192.168.1.99']);

  link.stop();
  assert.equal(link.moveTo('192.168.1.55'), false);
});

test('only a device that accepted the connection is tried with another protocol', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const sockets: FakeSocket[] = [];
  const lines: string[] = [];
  const write = (text: string): void => { lines.push(text); };
  const link = new LocalLink(
    { deviceId: 'device', name: 'Device', ip: '127.0.0.1', key: key.toString('utf8'), measure: [] },
    { info: write, warn: write, debug: () => undefined, error: write } as unknown as Log,
    () => {},
    (() => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as unknown as net.Socket;
    }),
  );
  const version = (): string => (link as unknown as { version: string }).version;
  const fail = (connected: boolean): void => {
    const socket = sockets.at(-1);
    assert.ok(socket);
    if (connected) {
      socket.emit('connect');
    }
    socket.emit('close');
    t.mock.timers.tick(60_000);
  };

  link.start();
  fail(false);
  fail(false);
  fail(false);
  assert.equal(version(), '3.3');
  assert.ok(lines[0]?.includes('cannot be reached'));
  assert.equal(lines.some(line => line.includes('Other protocols')), false);
  fail(true);
  assert.equal(version(), '3.4');
  assert.ok(lines.some(line => line.includes('Other protocols')));
  link.stop();
});

test('colours and raw data are not taken from the local connection, because they arrive in another encoding', () => {
  const entry = (code: string, type: string): SchemaEntry => ({ code, type: type as SchemaEntry['type'], mode: 'rw', property: {} });
  const schema = [entry('switch_led', 'Boolean'), entry('bright_value_v2', 'Integer'), entry('work_mode', 'Enum'), entry('colour_data_v2', 'Json'), entry('scene', 'Raw')];
  assert.deepEqual(localCodes(schema), ['switch_led', 'bright_value_v2', 'work_mode']);
});

test('a device that only confirms the receipt but never sends a value is given up, and a device without power does not count as a key problem', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const sockets: FakeSocket[] = [];
  const link = new LocalLink(
    { deviceId: 'device', name: 'Device', ip: '127.0.0.1', key: key.toString('utf8') },
    { info: () => undefined, warn: () => undefined, debug: () => undefined, error: () => undefined } as unknown as Log,
    () => {},
    (() => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as unknown as net.Socket;
    }),
  );
  link.start();
  const first = sockets[0];
  assert.ok(first);
  let destroyed = false;
  first.destroy = (() => {
    destroyed = true;
    return first;
  }) as typeof first.destroy;
  first.emit('connect');
  for (let second = 1; second <= 9; second += 1) {
    t.mock.timers.tick(1000);
    if (!destroyed) {
      first.emit('data', frame(second, 0x12, Buffer.alloc(4)));
    }
  }
  assert.equal(destroyed, true);
  first.emit('close');
  assert.equal(link.failedAttempts, 1);

  t.mock.timers.tick(5_000);
  sockets.at(-1)?.emit('close');
  assert.equal(sockets.length, 2);
  assert.equal(link.failedAttempts, 1, 'the second attempt did not reach the device');
  link.stop();
});

test('the end of a connection that worked is reported once, not the end of a failed try and not a stop', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const sockets: FakeSocket[] = [];
  let ends = 0;
  const link = new LocalLink(
    { deviceId: 'device', name: 'Device', ip: '127.0.0.1', key: key.toString('utf8'), onEnd: () => { ends += 1; assert.equal(link.connected, false); } },
    { info: () => undefined, warn: () => undefined, debug: () => undefined, error: () => undefined } as unknown as Log,
    () => {},
    (() => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as unknown as net.Socket;
    }),
  );
  const answer = frame(1, 0x0a, encrypt(key, Buffer.from(JSON.stringify({ dps: { '1': true } }), 'utf8')));
  link.start();
  sockets[0]?.emit('connect');
  sockets[0]?.emit('data', answer);
  assert.equal(link.connected, true);
  sockets[0]?.emit('close');
  assert.equal(ends, 1);
  t.mock.timers.tick(60_000);
  sockets.at(-1)?.emit('close');
  assert.equal(ends, 1);
  t.mock.timers.tick(60_000);
  sockets.at(-1)?.emit('connect');
  sockets.at(-1)?.emit('data', answer);
  link.stop();
  sockets.at(-1)?.emit('close');
  assert.equal(ends, 1);
});

test('the search tries every protocol once, without a second round for an unanswered handshake', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const sockets: FakeSocket[] = [];
  const tried: string[] = [];
  const warnings: string[] = [];
  const link = new LocalLink(
    { deviceId: 'device', name: 'Device', ip: '127.0.0.1', key: key.toString('utf8'), measure: [18, 19, 20] },
    { info: () => undefined, warn: (text: string) => { warnings.push(text); }, debug: () => undefined, error: () => undefined } as unknown as Log,
    () => {},
    (() => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as unknown as net.Socket;
    }),
  );
  link.start();
  for (let i = 0; i < 9; i += 1) {
    const socket = sockets.at(-1);
    const inner = link as unknown as { version: string; plain: boolean };
    tried.push(inner.version + (inner.plain ? ' plain' : ''));
    socket?.emit('connect');
    socket?.emit('close');
    assert.equal(warnings.length, i < 3 ? 0 : 1, `after try ${i + 1}`);
    t.mock.timers.tick(60_000);
  }
  assert.deepEqual(tried, ['3.3', '3.3 plain', '3.4', '3.5', '3.3', '3.3 plain', '3.4', '3.5', '3.3']);
  link.stop();
});

/** Lets every connection of a link fail right after it was accepted, and returns what was tried and logged. */
function failingLink(t: TestContext, known: FoundProtocol, tries: number): { tried: string[]; warningsAfter: number[]; infosAfter: number[] } {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const sockets: FakeSocket[] = [];
  let warnings = 0;
  let infos = 0;
  const link = new LocalLink(
    { deviceId: 'device', name: 'Device', ip: '127.0.0.1', key: key.toString('utf8'), measure: [18, 19, 20], known },
    { info: () => { infos += 1; }, warn: () => { warnings += 1; }, debug: () => undefined, error: () => undefined } as unknown as Log,
    () => {},
    (() => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as unknown as net.Socket;
    }),
  );
  const result = { tried: [] as string[], warningsAfter: [] as number[], infosAfter: [] as number[] };
  link.start();
  for (let i = 0; i < tries; i += 1) {
    const inner = link as unknown as { version: string; plain: boolean };
    result.tried.push(inner.version + (inner.plain ? ' plain' : ''));
    sockets.at(-1)?.emit('connect');
    sockets.at(-1)?.emit('close');
    result.warningsAfter.push(warnings);
    result.infosAfter.push(infos);
    t.mock.timers.tick(60_000);
  }
  link.stop();
  return result;
}

test('a known protocol is tried first and twice, then the others, and the warning comes when all have failed', t => {
  const { tried, warningsAfter, infosAfter } = failingLink(t, { version: '3.5', plain: false }, 7);
  assert.deepEqual(tried, ['3.5', '3.5', '3.3', '3.3 plain', '3.4', '3.5', '3.3']);
  assert.deepEqual(warningsAfter, [0, 0, 0, 0, 1, 1, 1]);
  assert.deepEqual(infosAfter, [0, 1, 1, 1, 1, 1, 1]);
});

test('a device that needed the plain query gets it after one normal try, as before', t => {
  assert.deepEqual(failingLink(t, { version: '3.3', plain: true }, 3).tried, ['3.3', '3.3 plain', '3.4']);
});

test('the protocol is told when the device answers for the first time, not after a reconnect', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const sockets: FakeSocket[] = [];
  const found: FoundProtocol[] = [];
  const link = new LocalLink(
    { deviceId: 'device', name: 'Device', ip: '127.0.0.1', key: key.toString('utf8'), onFound: value => { found.push(value); } },
    { info: () => undefined, warn: () => undefined, debug: () => undefined, error: () => undefined } as unknown as Log,
    () => {},
    (() => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as unknown as net.Socket;
    }),
  );
  const answer = frame(1, 0x0a, encrypt(key, Buffer.from(JSON.stringify({ dps: { '1': true } }), 'utf8')));
  link.start();
  for (let i = 0; i < 2; i += 1) {
    sockets.at(-1)?.emit('connect');
    sockets.at(-1)?.emit('data', answer);
    assert.equal(link.connected, true);
    sockets.at(-1)?.emit('close');
    t.mock.timers.tick(60_000);
  }
  assert.deepEqual(found, [{ version: '3.3', plain: false }]);
  link.stop();
});
