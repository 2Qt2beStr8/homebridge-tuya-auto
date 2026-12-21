import crypto from 'node:crypto';
import net from 'node:net';
import type { Log } from './api.js';
import type { DeviceStatus } from './types.js';

const PREFIX = 0x000055aa;
const SUFFIX = 0x0000aa55;
const CMD_STATUS = 0x08;
const CMD_DP_QUERY = 0x0a;
const CMD_UPDATE_DPS = 0x12;
const PORT = 6668;
const POLL_MS = 5_000;
const CONNECT_TIMEOUT_MS = 5_000;
const ANSWER_TIMEOUT_MS = 8_000;
const MAX_PENDING_BYTES = 64 * 1024;
const RETRY_MS = [5_000, 15_000, 30_000, 60_000];
/** Current, power and voltage. Many outlets only measure them again when asked. */
const MEASUREMENT_DPS = [18, 19, 20];
const RESET_HINT = 'the device closed the connection. Check the local key and the IP address, and make sure no other app or program uses its local connection';

/** Local settings of an entry under Single devices. */
export interface LocalSetting {
  localIp?: string;
  localKey?: string;
}

/** Usual data point numbers of Tuya outlets. */
const DEFAULT_DPS: Record<string, number> = {
  switch_1: 1,
  switch_2: 2,
  switch_3: 3,
  switch_4: 4,
  countdown_1: 9,
  add_ele: 17,
  cur_current: 18,
  cur_power: 19,
  cur_voltage: 20,
  fault: 26,
};

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

export function crc32(buffer: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buffer) {
    c = (crcTable[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function localKeyValid(key: string): boolean {
  return Buffer.byteLength(key, 'utf8') === 16;
}

export function encrypt(key: Buffer, data: Buffer): Buffer {
  const cipher = crypto.createCipheriv('aes-128-ecb', key, null);
  return Buffer.concat([cipher.update(data), cipher.final()]);
}

export function decrypt(key: Buffer, data: Buffer): Buffer {
  const cipher = crypto.createDecipheriv('aes-128-ecb', key, null);
  return Buffer.concat([cipher.update(data), cipher.final()]);
}

export function frame(seq: number, cmd: number, payload: Buffer): Buffer {
  const head = Buffer.alloc(16);
  head.writeUInt32BE(PREFIX, 0);
  head.writeUInt32BE(seq, 4);
  head.writeUInt32BE(cmd, 8);
  head.writeUInt32BE(payload.length + 8, 12);
  const body = Buffer.concat([head, payload]);
  const tail = Buffer.alloc(8);
  tail.writeUInt32BE(crc32(body), 0);
  tail.writeUInt32BE(SUFFIX, 4);
  return Buffer.concat([body, tail]);
}

export interface Packet {
  seq: number;
  cmd: number;
  payload: Buffer;
  valid: boolean;
}

export function parseFrames(buffer: Buffer): { packets: Packet[]; rest: Buffer } {
  const packets: Packet[] = [];
  let offset = 0;
  while (buffer.length - offset >= 24) {
    if (buffer.readUInt32BE(offset) !== PREFIX) {
      offset += 1;
      continue;
    }
    const end = offset + 16 + buffer.readUInt32BE(offset + 12);
    if (end > buffer.length) {
      break;
    }
    packets.push({
      seq: buffer.readUInt32BE(offset + 4),
      cmd: buffer.readUInt32BE(offset + 8),
      payload: buffer.subarray(offset + 16, end - 8),
      valid: crc32(buffer.subarray(offset, end - 8)) === buffer.readUInt32BE(end - 8),
    });
    offset = end;
  }
  return { packets, rest: buffer.subarray(offset) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Decrypts a payload from the device. Status messages start with the version header "3.3", answers may start with a return code. */
export function readPayload(key: Buffer, payload: Buffer): Record<string, unknown> | undefined {
  const offsets = payload.subarray(0, 3).toString('latin1') === '3.3' ? [15] : [0, 4];
  for (const offset of offsets) {
    try {
      const parsed: unknown = JSON.parse(decrypt(key, payload.subarray(offset)).toString('utf8'));
      if (isRecord(parsed)) {
        return parsed;
      }
    } catch {
      /* try the next offset */
    }
  }
  return undefined;
}

export function dpsOf(message: Record<string, unknown>): Record<string, unknown> | undefined {
  const direct = message['dps'];
  if (isRecord(direct)) {
    return direct;
  }
  const data = message['data'];
  if (isRecord(data)) {
    const nested = data['dps'];
    if (isRecord(nested)) {
      return nested;
    }
  }
  return undefined;
}

/** Data point number to Tuya code, for the codes that the device has in its schema. */
export function dpCodes(codes: string[]): Map<string, string> {
  const result = new Map<string, string>();
  for (const code of codes) {
    const id = DEFAULT_DPS[code];
    if (id !== undefined) {
      result.set(String(id), code);
    }
  }
  return result;
}

export function toStatus(dps: Record<string, unknown>, codes: Map<string, string>): DeviceStatus[] {
  const result: DeviceStatus[] = [];
  for (const [id, value] of Object.entries(dps)) {
    const code = codes.get(id);
    if (code !== undefined && (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean')) {
      result.push({ code, value });
    }
  }
  return result;
}

/** Local values replace the (often older) values from the cloud. */
export function overlayStatus(base: DeviceStatus[], latest: Map<string, DeviceStatus>): DeviceStatus[] {
  const merged = new Map(base.map(item => [item.code, item]));
  for (const [code, item] of latest) {
    merged.set(code, item);
  }
  return [...merged.values()];
}

export interface LocalOptions {
  deviceId: string;
  name: string;
  ip: string;
  key: string;
}

/** Keeps a connection to one device in the local network and reports its data points. Protocol 3.3 only. */
export class LocalLink {
  private readonly key: Buffer;
  private socket: net.Socket | undefined;
  private pending: Buffer = Buffer.alloc(0);
  private seq = 0;
  private pollTimer: NodeJS.Timeout | undefined;
  private answerTimer: NodeJS.Timeout | undefined;
  private retryTimer: NodeJS.Timeout | undefined;
  private failures = 0;
  private stopped = false;
  private answered = false;
  private everAnswered = false;
  /** True while the plain query is used without the command that asks the device to measure again. */
  private plain = false;
  private reason: string | undefined;

  constructor(
    private readonly options: LocalOptions,
    private readonly log: Log,
    private readonly onDps: (dps: Record<string, unknown>) => void,
  ) {
    this.key = Buffer.from(options.key, 'utf8');
  }

  get connected(): boolean {
    return this.answered && this.socket !== undefined && !this.socket.destroyed;
  }

  start(): void {
    this.stopped = false;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    }
    this.socket?.destroy();
  }

  private open(): void {
    if (this.stopped) {
      return;
    }
    const socket = net.connect({ host: this.options.ip, port: PORT });
    this.socket = socket;
    this.pending = Buffer.alloc(0);
    this.answered = false;
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 10_000);
    socket.setTimeout(CONNECT_TIMEOUT_MS);
    socket.on('timeout', () => {
      this.reason = `no connection within ${CONNECT_TIMEOUT_MS / 1000} seconds`;
      socket.destroy();
    });
    socket.on('connect', () => {
      socket.setTimeout(0);
      this.query();
      this.pollTimer = setInterval(() => {
        this.query();
      }, POLL_MS);
      this.pollTimer.unref();
    });
    socket.on('data', (data: Buffer) => {
      this.receive(data);
    });
    socket.on('error', (error: Error) => {
      this.reason = error.message;
    });
    socket.on('close', () => {
      this.closed(socket);
    });
  }

  private clearTimers(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
    this.clearAnswer();
  }

  private clearAnswer(): void {
    if (this.answerTimer) {
      clearTimeout(this.answerTimer);
      this.answerTimer = undefined;
    }
  }

  private send(socket: net.Socket, cmd: number, body: object): void {
    this.seq += 1;
    socket.write(frame(this.seq, cmd, encrypt(this.key, Buffer.from(JSON.stringify(body), 'utf8'))));
  }

  private query(): void {
    const socket = this.socket;
    if (!socket || socket.destroyed) {
      return;
    }
    const id = this.options.deviceId;
    // Many outlets only measure power again when asked. The device then sends the new values.
    if (!this.plain) {
      this.send(socket, CMD_UPDATE_DPS, { dpId: MEASUREMENT_DPS });
    }
    this.send(socket, CMD_DP_QUERY, { gwId: id, devId: id, uid: id, t: String(Math.floor(Date.now() / 1000)) });
    if (!this.answerTimer) {
      this.answerTimer = setTimeout(() => {
        this.answerTimer = undefined;
        this.reason = `no answer within ${ANSWER_TIMEOUT_MS / 1000} seconds`;
        this.socket?.destroy();
      }, ANSWER_TIMEOUT_MS);
      this.answerTimer.unref();
    }
  }

  private receive(data: Buffer): void {
    this.pending = Buffer.concat([this.pending, data]);
    if (this.pending.length > MAX_PENDING_BYTES) {
      this.pending = Buffer.alloc(0);
      this.reason = 'too much data that could not be read';
      this.socket?.destroy();
      return;
    }
    const { packets, rest } = parseFrames(this.pending);
    this.pending = rest;
    for (const packet of packets) {
      this.clearAnswer();
      if (!packet.valid || (packet.cmd !== CMD_DP_QUERY && packet.cmd !== CMD_STATUS)) {
        continue;
      }
      const message = readPayload(this.key, packet.payload);
      const dps = message === undefined ? undefined : dpsOf(message);
      if (dps === undefined) {
        if (!this.answered && packet.cmd === CMD_DP_QUERY) {
          this.reason = 'the answer could not be read. Wrong local key, or the device uses protocol 3.4 or 3.5';
          this.socket?.destroy();
        }
        continue;
      }
      if (!this.answered) {
        this.answered = true;
        this.everAnswered = true;
        this.failures = 0;
        const note = this.plain ? ' (plain queries, the device is not asked to measure again)' : '';
        this.log.info('%s: local connection to %s established%s.', this.options.name, this.options.ip, note);
      }
      this.onDps(dps);
    }
  }

  private closed(socket: net.Socket): void {
    this.clearTimers();
    if (this.socket === socket) {
      this.socket = undefined;
    }
    this.answered = false;
    if (this.stopped) {
      return;
    }
    this.failures += 1;
    // A device that never answered may not understand the command that asks it to measure again. Try both ways.
    if (!this.everAnswered) {
      this.plain = !this.plain;
    }
    const raw = this.reason ?? 'connection closed';
    const reason = raw.includes('ECONNRESET') ? `${raw}, ${RESET_HINT}` : raw;
    this.reason = undefined;
    const message = '%s: local connection to %s failed (%s). The cloud is used meanwhile. Trying again.';
    if (this.failures === 1) {
      this.log.warn(message, this.options.name, this.options.ip, reason);
    } else {
      this.log.debug(message, this.options.name, this.options.ip, reason);
    }
    const delay = RETRY_MS[Math.min(this.failures, RETRY_MS.length) - 1] ?? 60_000;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.open();
    }, delay);
    this.retryTimer.unref();
  }
}
