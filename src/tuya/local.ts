import crypto from 'node:crypto';
import net from 'node:net';
import type { Log } from './api.js';
import type { DeviceStatus, SchemaEntry } from './types.js';

const PREFIX = 0x000055aa;
const SUFFIX = 0x0000aa55;
const PREFIX_35 = 0x00006699;
const SUFFIX_35 = 0x00009966;
const CMD_SESS_KEY_START = 0x03;
const CMD_SESS_KEY_RESPONSE = 0x04;
const CMD_SESS_KEY_FINISH = 0x05;
const CMD_CONTROL = 0x07;
const CMD_STATUS = 0x08;
const CMD_DP_QUERY = 0x0a;
const CMD_CONTROL_NEW = 0x0d;
const CMD_UPDATE_DPS = 0x12;
const CMD_DP_QUERY_NEW = 0x10;
const HMAC_BYTES = 32;
const NONCE_BYTES = 16;
const IV_BYTES = 12;
const GCM_TAG_BYTES = 16;
const HEADER_35_BYTES = 18;
const PORT = 6668;
const POLL_MS = 5_000;
const CONNECT_TIMEOUT_MS = 5_000;
const ANSWER_TIMEOUT_MS = 8_000;
const MAX_PENDING_BYTES = 64 * 1024;
const RETRY_MS = [5_000, 15_000, 30_000, 60_000];
/** Three protocols, each with and without the command that asks the outlet to measure again. */
const SEARCH_ROUNDS = 6;
/** Current, power and voltage. Many outlets only measure them again when asked. */
const MEASUREMENT_CODES = ['cur_current', 'cur_power', 'cur_voltage'];
const MEASUREMENT_DPS = [18, 19, 20];
const RESET_HINT = 'the device closed the connection. Check the local key and the IP address, and make sure no other app or program uses its local connection';

/** Local protocol versions that the plugin can speak. */
export type LocalProtocol = '3.3' | '3.4' | '3.5';

/** Local settings of an entry under Single devices. */
export interface LocalSetting {
  localIp?: string;
  localKey?: string;
}

/** Usual data point numbers of Tuya outlets. They are used when Tuya does not tell the numbers of a device. */
const DEFAULT_DPS: Record<string, number> = {
  switch: 1,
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

/** AES-128-ECB without padding. The data has to be a multiple of 16 bytes. */
export function encryptRaw(key: Buffer, data: Buffer): Buffer {
  const cipher = crypto.createCipheriv('aes-128-ecb', key, null);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(data), cipher.final()]);
}

export function decryptRaw(key: Buffer, data: Buffer): Buffer {
  const cipher = crypto.createDecipheriv('aes-128-ecb', key, null);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(data), cipher.final()]);
}

export function hmac(key: Buffer, data: Buffer): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function xorNonces(a: Buffer, b: Buffer): Buffer {
  const mixed = Buffer.alloc(NONCE_BYTES);
  for (let i = 0; i < NONCE_BYTES; i += 1) {
    mixed[i] = (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return mixed;
}

/** Protocol 3.4: the key of one connection is made from both nonces and the local key. */
export function sessionKey(localKey: Buffer, localNonce: Buffer, remoteNonce: Buffer): Buffer {
  return encryptRaw(localKey, xorNonces(localNonce, remoteNonce));
}

/** Protocol 3.5: like 3.4, but the mixed nonces are encrypted with AES-GCM and the first 12 bytes of the local nonce as IV. */
export function sessionKey35(localKey: Buffer, localNonce: Buffer, remoteNonce: Buffer): Buffer {
  const cipher = crypto.createCipheriv('aes-128-gcm', localKey, localNonce.subarray(0, IV_BYTES));
  return Buffer.concat([cipher.update(xorNonces(localNonce, remoteNonce)), cipher.final()]);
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

/** Protocol 3.4 frame: the CRC is replaced by an HMAC-SHA256 over the header and the payload. */
export function frame34(seq: number, cmd: number, payload: Buffer, key: Buffer): Buffer {
  const head = Buffer.alloc(16);
  head.writeUInt32BE(PREFIX, 0);
  head.writeUInt32BE(seq, 4);
  head.writeUInt32BE(cmd, 8);
  head.writeUInt32BE(payload.length + HMAC_BYTES + 4, 12);
  const body = Buffer.concat([head, payload]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(SUFFIX, 0);
  return Buffer.concat([body, hmac(key, body), tail]);
}

/** Protocol 3.5 frame: the payload is encrypted with AES-GCM. The header is authenticated but not encrypted. */
export function frame35(seq: number, cmd: number, payload: Buffer, key: Buffer): Buffer {
  const head = Buffer.alloc(HEADER_35_BYTES);
  head.writeUInt32BE(PREFIX_35, 0);
  head.writeUInt16BE(0, 4);
  head.writeUInt32BE(seq, 6);
  head.writeUInt32BE(cmd, 10);
  head.writeUInt32BE(IV_BYTES + payload.length + GCM_TAG_BYTES, 14);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-128-gcm', key, iv);
  cipher.setAAD(head.subarray(4, HEADER_35_BYTES));
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(SUFFIX_35, 0);
  return Buffer.concat([head, iv, encrypted, cipher.getAuthTag(), tail]);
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
    const payloadLength = buffer.readUInt32BE(offset + 12);
    if (payloadLength < 8 || payloadLength > MAX_PENDING_BYTES - 16) {
      offset += 1;
      continue;
    }
    const end = offset + 16 + payloadLength;
    if (end > buffer.length) {
      break;
    }
    packets.push({
      seq: buffer.readUInt32BE(offset + 4),
      cmd: buffer.readUInt32BE(offset + 8),
      payload: buffer.subarray(offset + 16, end - 8),
      valid: crc32(buffer.subarray(offset, end - 8)) === buffer.readUInt32BE(end - 8) && buffer.readUInt32BE(end - 4) === SUFFIX,
    });
    offset = end;
  }
  return { packets, rest: buffer.subarray(offset) };
}

/** Reads protocol 3.4 frames. With a key the HMAC is checked too, without a key only the end marker. */
export function parseFrames34(buffer: Buffer, key?: Buffer): { packets: Packet[]; rest: Buffer } {
  const packets: Packet[] = [];
  const minimum = 16 + HMAC_BYTES + 4;
  let offset = 0;
  while (buffer.length - offset >= minimum) {
    if (buffer.readUInt32BE(offset) !== PREFIX) {
      offset += 1;
      continue;
    }
    const length = buffer.readUInt32BE(offset + 12);
    if (length < HMAC_BYTES + 4 || length > MAX_PENDING_BYTES - 16) {
      offset += 1;
      continue;
    }
    const end = offset + 16 + length;
    if (end > buffer.length) {
      break;
    }
    const body = buffer.subarray(offset, end - HMAC_BYTES - 4);
    const mac = buffer.subarray(end - HMAC_BYTES - 4, end - 4);
    const endMarker = buffer.readUInt32BE(end - 4) === SUFFIX;
    const macMatches = key === undefined || crypto.timingSafeEqual(hmac(key, body), mac);
    packets.push({
      seq: buffer.readUInt32BE(offset + 4),
      cmd: buffer.readUInt32BE(offset + 8),
      payload: body.subarray(16),
      valid: endMarker && macMatches,
    });
    offset = end;
  }
  return { packets, rest: buffer.subarray(offset) };
}

/** Reads protocol 3.5 frames and decrypts them with the key. A packet that cannot be verified is marked invalid and has an empty payload. */
export function parseFrames35(buffer: Buffer, key: Buffer): { packets: Packet[]; rest: Buffer } {
  const packets: Packet[] = [];
  const minimum = HEADER_35_BYTES + IV_BYTES + GCM_TAG_BYTES + 4;
  let offset = 0;
  while (buffer.length - offset >= minimum) {
    if (buffer.readUInt32BE(offset) !== PREFIX_35) {
      offset += 1;
      continue;
    }
    const length = buffer.readUInt32BE(offset + 14);
    if (length < IV_BYTES + GCM_TAG_BYTES || length > MAX_PENDING_BYTES - HEADER_35_BYTES - 4) {
      offset += 1;
      continue;
    }
    const end = offset + HEADER_35_BYTES + length + 4;
    if (end > buffer.length) {
      break;
    }
    const dataStart = offset + HEADER_35_BYTES;
    const iv = buffer.subarray(dataStart, dataStart + IV_BYTES);
    const encrypted = buffer.subarray(dataStart + IV_BYTES, dataStart + length - GCM_TAG_BYTES);
    const tag = buffer.subarray(dataStart + length - GCM_TAG_BYTES, dataStart + length);
    const endMarker = buffer.readUInt32BE(end - 4) === SUFFIX_35;
    let payload: Buffer = Buffer.alloc(0);
    let valid = false;
    try {
      const decipher = crypto.createDecipheriv('aes-128-gcm', key, iv);
      decipher.setAAD(buffer.subarray(offset + 4, dataStart));
      decipher.setAuthTag(tag);
      payload = Buffer.concat([decipher.update(encrypted), decipher.final()]);
      valid = endMarker;
    } catch {
      payload = Buffer.alloc(0);
    }
    packets.push({
      seq: buffer.readUInt32BE(offset + 6),
      cmd: buffer.readUInt32BE(offset + 10),
      payload,
      valid,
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

/** Protocol 3.4: the payload may start with a 4 byte return code. Encrypted data is a multiple of 16 bytes long. */
export function withoutReturnCode(payload: Buffer): Buffer {
  return payload.length % 16 === 4 ? payload.subarray(4) : payload;
}

/** Decrypts a protocol 3.4 payload with the session key. Status messages start with a 15 byte header. */
export function readPayload34(key: Buffer, payload: Buffer): Record<string, unknown> | undefined {
  try {
    let text = decrypt(key, withoutReturnCode(payload));
    if (text.subarray(0, 3).toString('latin1') === '3.4') {
      text = text.subarray(15);
    }
    const parsed: unknown = JSON.parse(text.toString('utf8'));
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Protocol 3.5: the decrypted payload may start with a return code and a version header. The JSON starts at the first brace. */
export function readPayload35(plain: Buffer): Record<string, unknown> | undefined {
  const start = plain.indexOf(0x7b);
  if (start < 0) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(plain.subarray(start).toString('utf8'));
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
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

/**
 * Codes whose local value looks the same as in the cloud. Colours (Json) and raw data arrive in another encoding
 * over the local connection, so their values keep coming from the cloud.
 */
export function localCodes(schema: SchemaEntry[]): string[] {
  return schema.filter(entry => entry.type !== 'Json' && entry.type !== 'Raw').map(entry => entry.code);
}

/**
 * Data point number of every code. If Tuya told the numbers of the device, only those are used.
 * Otherwise the usual numbers of Tuya outlets are used for the codes that the device has.
 */
export function resolveDpIds(codes: string[], ids?: Map<string, number>): Map<string, number> {
  const result = new Map<string, number>();
  const known = ids !== undefined && ids.size > 0;
  for (const code of codes) {
    const id = known ? ids.get(code) : DEFAULT_DPS[code];
    if (id !== undefined) {
      result.set(code, id);
    }
  }
  return result;
}

/** Data point number to Tuya code. */
export function dpCodes(codes: string[], ids?: Map<string, number>): Map<string, string> {
  const result = new Map<string, string>();
  for (const [code, id] of resolveDpIds(codes, ids)) {
    result.set(String(id), code);
  }
  return result;
}

/** Data point numbers of current, power and voltage, for the command that asks the device to measure again. */
export function measureIds(ids: Map<string, number>): number[] {
  return MEASUREMENT_CODES.flatMap(code => {
    const id = ids.get(code);
    return id === undefined ? [] : [id];
  });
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

/** Describes when and how a connection ended, for the log. */
export function describeEnd(connectedMs: number | undefined, sent: number, received: number): string {
  if (connectedMs === undefined) {
    return 'no connection was established';
  }
  return `the connection ended ${connectedMs} ms after it was established, ${sent} bytes sent, ${received} bytes received`;
}

/** The version header that protocols 3.3, 3.4 and 3.5 put in front of a command: the version and 12 zero bytes. */
export function versionHeader(version: LocalProtocol): Buffer {
  return Buffer.concat([Buffer.from(version, 'latin1'), Buffer.alloc(12)]);
}

/** A connection moves to a new IP address at most this often, so two devices answering for one ID cannot make it jump. */
const MOVE_MIN_MS = 30_000;

/** The way in which a device answered. */
export interface FoundProtocol {
  version: LocalProtocol;
  /** True if the device only answered the plain query. */
  plain: boolean;
}

export interface LocalOptions {
  deviceId: string;
  name: string;
  ip: string;
  key: string;
  /** Data point numbers of current, power and voltage. Without them the usual numbers are used. An empty list means the device has none. */
  measure?: number[];
  /** What worked in an earlier run. It is tried first. If it no longer works, the other protocols are searched as usual. */
  known?: FoundProtocol | undefined;
  /** Called when the device answers for the first time. */
  onFound?: (found: FoundProtocol) => void;
  /** Called when a connection that worked has ended. It is not called after stop(). */
  onEnd?: () => void;
}

/** Keeps a connection to one device in the local network and reports its data points. Protocols 3.3, 3.4 and 3.5. */
export class LocalLink {
  private readonly key: Buffer;
  private socket: net.Socket | undefined;
  private pending: Buffer = Buffer.alloc(0);
  private seq = 0;
  private pollTimer: NodeJS.Timeout | undefined;
  private answerTimer: NodeJS.Timeout | undefined;
  private retryTimer: NodeJS.Timeout | undefined;
  private failures = 0;
  /** Failed attempts in which the device accepted the connection. Only those say something about the protocol. */
  private protocolFailures = 0;
  private searchReported = false;
  /** Failed attempts in a row that reached the device. Only those say something about the key. */
  private reachedFailures = 0;
  private stopped = false;
  private answered = false;
  private everAnswered = false;
  private movedAt = 0;
  /** Protocol that is tried now. A device that never answered is tried with all of them. */
  private version: LocalProtocol;
  /** True while the plain query is used without the command that asks the device to measure again. */
  private plain = false;
  private localNonce: Buffer | undefined;
  private session: Buffer | undefined;
  private reason: string | undefined;
  private connectedAt: number | undefined;
  private sentBytes = 0;
  private receivedBytes = 0;
  private lastDataAt = 0;

  constructor(
    private readonly options: LocalOptions,
    private readonly log: Log,
    private readonly onDps: (dps: Record<string, unknown>) => void,
    private readonly connectClient: (options: net.NetConnectOpts) => net.Socket = net.connect,
  ) {
    this.key = Buffer.from(options.key, 'utf8');
    this.version = this.firstVersion;
  }

  private get firstVersion(): LocalProtocol {
    return this.options.known?.version ?? '3.3';
  }

  get connected(): boolean {
    return this.answered && this.socket !== undefined && !this.socket.destroyed;
  }

  /**
   * The device announced a new IP address (for example after a router restart): connect to it.
   * Returns false if the address is the same, or if the connection was moved less than 30 seconds ago.
   */
  moveTo(ip: string): boolean {
    if (this.stopped || ip === this.options.ip || Date.now() - this.movedAt < MOVE_MIN_MS) {
      return false;
    }
    this.movedAt = Date.now();
    this.log.info('%s: the device has a new IP address, %s. The local connection moves there.', this.options.name, ip);
    this.options.ip = ip;
    this.stop();
    this.start();
    return true;
  }

  /** Number of failed attempts in a row in which the device accepted the connection. A device without power does not count. Reset when the device answers. */
  get failedAttempts(): number {
    return this.reachedFailures;
  }

  /** Time of the last data points that the device sent. */
  get dataAt(): number {
    return this.lastDataAt;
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

  /** Sends new values to the device. Returns false if the connection cannot take commands now. */
  setDps(dps: Record<string, string | number | boolean>): boolean {
    const socket = this.socket;
    if (!socket || socket.destroyed || !this.answered) {
      return false;
    }
    const id = this.options.deviceId;
    const t = Math.floor(Date.now() / 1000);
    if (this.version === '3.3') {
      const body = Buffer.from(JSON.stringify({ devId: id, uid: id, t: String(t), dps }), 'utf8');
      this.seq += 1;
      this.write(socket, frame(this.seq, CMD_CONTROL, Buffer.concat([versionHeader('3.3'), encrypt(this.key, body)])));
    } else {
      const session = this.session;
      if (!session) {
        return false;
      }
      const body = Buffer.concat([versionHeader(this.version), Buffer.from(JSON.stringify({ protocol: 5, t, data: { dps } }), 'utf8')]);
      this.write(socket, this.pack(CMD_CONTROL_NEW, body, session));
    }
    this.query();
    return true;
  }

  private get measures(): boolean {
    return (this.options.measure ?? MEASUREMENT_DPS).length > 0;
  }

  private open(): void {
    if (this.stopped) {
      return;
    }
    const socket = this.connectClient({ host: this.options.ip, port: PORT });
    this.socket = socket;
    this.pending = Buffer.alloc(0);
    this.answered = false;
    this.localNonce = undefined;
    this.session = undefined;
    this.connectedAt = undefined;
    this.sentBytes = 0;
    this.receivedBytes = 0;
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 10_000);
    socket.setTimeout(CONNECT_TIMEOUT_MS);
    socket.on('timeout', () => {
      if (this.socket !== socket || this.stopped) return;
      this.reason = `no connection within ${CONNECT_TIMEOUT_MS / 1000} seconds`;
      socket.destroy();
    });
    socket.on('connect', () => {
      if (this.socket !== socket || this.stopped) return;
      socket.setTimeout(0);
      this.connectedAt = Date.now();
      if (this.version === '3.3') {
        this.startPolling();
      } else {
        this.negotiate(socket);
      }
    });
    socket.on('data', (data: Buffer) => {
      if (this.socket !== socket || this.stopped) return;
      this.receivedBytes += data.length;
      this.receive(data);
    });
    socket.on('error', (error: Error) => {
      if (this.socket !== socket || this.stopped) return;
      this.reason = error.message;
    });
    socket.on('close', () => {
      this.closed(socket);
    });
  }

  private startPolling(): void {
    this.query();
    this.pollTimer = setInterval(() => {
      this.query();
    }, POLL_MS);
    this.pollTimer.unref();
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

  private armAnswer(): void {
    if (this.answerTimer) {
      return;
    }
    this.answerTimer = setTimeout(() => {
      this.answerTimer = undefined;
      this.reason = `no answer within ${ANSWER_TIMEOUT_MS / 1000} seconds`;
      this.socket?.destroy();
    }, ANSWER_TIMEOUT_MS);
    this.answerTimer.unref();
  }

  private fail(reason: string): void {
    this.reason = reason;
    this.socket?.destroy();
  }

  private write(socket: net.Socket, data: Buffer): void {
    this.sentBytes += data.length;
    socket.write(data);
  }

  /** Packs a message in the format of the protocol in use. */
  private pack(cmd: number, data: Buffer, key: Buffer): Buffer {
    this.seq += 1;
    if (this.version === '3.5') {
      return frame35(this.seq, cmd, data, key);
    }
    if (this.version === '3.4') {
      return frame34(this.seq, cmd, encrypt(key, data), key);
    }
    return frame(this.seq, cmd, encrypt(key, data));
  }

  private send(socket: net.Socket, cmd: number, body: object): void {
    this.write(socket, this.pack(cmd, Buffer.from(JSON.stringify(body), 'utf8'), this.session ?? this.key));
  }

  /** Protocols 3.4 and 3.5, step 1: send a random number to the device. */
  private negotiate(socket: net.Socket): void {
    const nonce = crypto.randomBytes(NONCE_BYTES);
    this.localNonce = nonce;
    this.write(socket, this.pack(CMD_SESS_KEY_START, nonce, this.key));
    this.armAnswer();
  }

  /** Steps 2 and 3: check the answer of the device, confirm it and derive the session key. */
  private finishNegotiation(packet: Packet): void {
    const socket = this.socket;
    const localNonce = this.localNonce;
    if (packet.cmd !== CMD_SESS_KEY_RESPONSE || !socket || !localNonce) {
      return;
    }
    let plain: Buffer;
    if (this.version === '3.5') {
      plain = packet.payload.length === NONCE_BYTES + HMAC_BYTES + 4 ? packet.payload.subarray(4) : packet.payload;
    } else {
      try {
        plain = decryptRaw(this.key, withoutReturnCode(packet.payload));
      } catch {
        this.fail('the handshake answer could not be read. Wrong local key');
        return;
      }
    }
    if (plain.length < NONCE_BYTES + HMAC_BYTES) {
      this.fail('the handshake answer is too short');
      return;
    }
    const remoteNonce = plain.subarray(0, NONCE_BYTES);
    const proof = plain.subarray(NONCE_BYTES, NONCE_BYTES + HMAC_BYTES);
    if (!crypto.timingSafeEqual(proof, hmac(this.key, localNonce))) {
      this.fail('the handshake was rejected. Wrong local key');
      return;
    }
    this.write(socket, this.pack(CMD_SESS_KEY_FINISH, hmac(this.key, remoteNonce), this.key));
    this.session = this.version === '3.5' ? sessionKey35(this.key, localNonce, remoteNonce) : sessionKey(this.key, localNonce, remoteNonce);
    this.clearAnswer();
    this.startPolling();
  }

  private query(): void {
    const socket = this.socket;
    if (!socket || socket.destroyed) {
      return;
    }
    const id = this.options.deviceId;
    const modern = this.version !== '3.3';
    if (modern && !this.session) {
      return;
    }
    // Many outlets only measure power again when asked. The device then sends the new values.
    const measure = this.options.measure ?? MEASUREMENT_DPS;
    if (!this.plain && measure.length > 0) {
      this.send(socket, CMD_UPDATE_DPS, { dpId: measure });
    }
    if (modern) {
      this.send(socket, CMD_DP_QUERY_NEW, {});
    } else {
      this.send(socket, CMD_DP_QUERY, { gwId: id, devId: id, uid: id, t: String(Math.floor(Date.now() / 1000)) });
    }
    this.armAnswer();
  }

  private receive(data: Buffer): void {
    this.pending = Buffer.concat([this.pending, data]);
    if (this.pending.length > MAX_PENDING_BYTES) {
      this.pending = Buffer.alloc(0);
      this.fail('too much data that could not be read');
      return;
    }
    if (this.version === '3.5') {
      this.receive35();
    } else if (this.version === '3.4') {
      this.receive34();
    } else {
      this.receive33();
    }
  }

  private receive33(): void {
    const { packets, rest } = parseFrames(this.pending);
    this.pending = rest;
    for (const packet of packets) {
      this.noteLife();
      if (!packet.valid || (packet.cmd !== CMD_DP_QUERY && packet.cmd !== CMD_STATUS)) {
        continue;
      }
      const message = readPayload(this.key, packet.payload);
      const dps = message === undefined ? undefined : dpsOf(message);
      if (dps === undefined) {
        if (!this.answered && packet.cmd === CMD_DP_QUERY) {
          this.fail('the answer could not be read. Wrong local key, or the device uses a newer protocol');
        }
        continue;
      }
      this.accept(dps);
    }
  }

  private receive34(): void {
    const { packets, rest } = parseFrames34(this.pending, this.session ?? this.key);
    this.pending = rest;
    for (const packet of packets) {
      this.noteLife();
      if (!packet.valid) {
        if (!this.answered) {
          this.fail(this.session ? 'an answer could not be verified' : 'the handshake answer could not be verified. Wrong local key');
        }
        continue;
      }
      const session = this.session;
      if (!session) {
        this.finishNegotiation(packet);
        continue;
      }
      if (packet.cmd !== CMD_DP_QUERY_NEW && packet.cmd !== CMD_DP_QUERY && packet.cmd !== CMD_STATUS) {
        continue;
      }
      const message = readPayload34(session, packet.payload);
      const dps = message === undefined ? undefined : dpsOf(message);
      if (dps === undefined) {
        if (!this.answered && packet.cmd === CMD_DP_QUERY_NEW) {
          this.fail('the answer could not be read after the handshake');
        }
        continue;
      }
      this.accept(dps);
    }
  }

  private receive35(): void {
    const { packets, rest } = parseFrames35(this.pending, this.session ?? this.key);
    this.pending = rest;
    for (const packet of packets) {
      this.noteLife();
      if (!packet.valid) {
        if (!this.answered) {
          this.fail(this.session ? 'an answer could not be verified' : 'the handshake answer could not be verified. Wrong local key');
        }
        continue;
      }
      if (!this.session) {
        this.finishNegotiation(packet);
        continue;
      }
      if (packet.cmd !== CMD_DP_QUERY_NEW && packet.cmd !== CMD_DP_QUERY && packet.cmd !== CMD_STATUS) {
        continue;
      }
      const message = readPayload35(packet.payload);
      const dps = message === undefined ? undefined : dpsOf(message);
      if (dps === undefined) {
        if (!this.answered && packet.cmd === CMD_DP_QUERY_NEW) {
          this.fail('the answer could not be read after the handshake');
        }
        continue;
      }
      this.accept(dps);
    }
  }

  /** Any sign of life counts for a device that has answered before. Until then only values count, a mere confirmation of receipt does not. */
  private noteLife(): void {
    if (this.answered) {
      this.clearAnswer();
    }
  }

  private accept(dps: Record<string, unknown>): void {
    this.clearAnswer();
    this.lastDataAt = Date.now();
    if (!this.answered) {
      this.answered = true;
      if (!this.everAnswered) {
        this.everAnswered = true;
        this.options.onFound?.({ version: this.version, plain: this.plain });
      }
      this.failures = 0;
      this.reachedFailures = 0;
      const notes: string[] = [];
      if (this.version !== '3.3') {
        notes.push(`protocol ${this.version}`);
      }
      if (this.plain) {
        notes.push('plain queries, the device is not asked to measure again');
      }
      const note = notes.length > 0 ? ` (${notes.join(', ')})` : '';
      this.log.info('%s: local connection to %s established%s.', this.options.name, this.options.ip, note);
    }
    this.onDps(dps);
  }

  private closed(socket: net.Socket): void {
    // A previous socket can emit close after stop() followed by an immediate restart.
    // It must not clear timers or mutate the state of the replacement connection.
    if (this.socket !== socket) return;
    this.clearTimers();
    if (this.socket === socket) {
      this.socket = undefined;
    }
    const worked = this.answered;
    this.answered = false;
    if (this.stopped) {
      return;
    }
    if (worked) {
      this.options.onEnd?.();
    }
    this.failures += 1;
    const tried = this.version;
    const searching = !this.everAnswered;
    const rounds = this.measures ? SEARCH_ROUNDS : SEARCH_ROUNDS / 2;
    const reached = this.connectedAt !== undefined;
    if (reached) {
      this.reachedFailures += 1;
    }
    // A device that was reached but never answered may need another way of querying or a newer protocol. Try every combination in turn.
    // Without a connection (device without power, wrong IP address) no protocol was tried, so nothing changes.
    // A protocol that worked before gets a second try, because the device may only have been busy for a moment.
    const known = this.options.known;
    const searchStart = known && !known.plain ? 2 : 1;
    if (searching && reached) {
      this.protocolFailures += 1;
    }
    if (searching && reached && this.protocolFailures >= searchStart) {
      // Without an answer to the handshake no query was sent, so the plain query would fail in the same way.
      const handshakeFailed = tried !== '3.3' && this.session === undefined;
      if (this.plain || !this.measures || handshakeFailed) {
        this.plain = false;
        this.version = this.version === '3.3' ? '3.4' : this.version === '3.4' ? '3.5' : '3.3';
      } else {
        this.plain = true;
      }
    }
    const raw = this.reason ?? 'connection closed';
    const base = raw.includes('ECONNRESET') ? `${raw}, ${RESET_HINT}` : raw;
    const connectedMs = this.connectedAt === undefined ? undefined : Date.now() - this.connectedAt;
    const reason = `${base}; ${describeEnd(connectedMs, this.sentBytes, this.receivedBytes)}`;
    this.reason = undefined;
    const name = this.options.name;
    const ip = this.options.ip;
    if (searching && !reached && this.failures === 1) {
      this.log.info('%s: cannot be reached at %s yet (%s). The cloud is used meanwhile. Trying again.', name, ip, reason);
    }
    if (searching && reached && this.protocolFailures === searchStart) {
      this.log.info('%s: no local answer from %s yet (%s). Other protocols are tried now. This can take a few minutes.', name, ip, reason);
    }
    const failedMessage = '%s: local connection to %s failed (%s; protocol %s). The cloud is used meanwhile. Trying again.';
    const allTried = searching && reached && tried !== this.version && this.version === this.firstVersion;
    if (allTried && !this.searchReported) {
      this.searchReported = true;
      this.log.warn('%s: local connection to %s failed with protocols 3.3, 3.4 and 3.5 (last attempt: %s). The cloud is used meanwhile. Trying again.', name, ip, reason);
    } else if (searching ? !reached && this.failures === rounds : this.failures === 1) {
      this.log.warn(failedMessage, name, ip, reason, tried);
    } else {
      this.log.debug(failedMessage, name, ip, reason, tried);
    }
    const delay = RETRY_MS[Math.min(this.failures, RETRY_MS.length) - 1] ?? 60_000;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.open();
    }, delay);
    this.retryTimer.unref();
  }
}
