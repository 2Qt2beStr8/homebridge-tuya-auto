import { createDecipheriv, randomUUID } from 'node:crypto';
import { connect } from 'mqtt';
import type { MqttClient } from 'mqtt';
import type { Log, TuyaApi } from './api.js';
import type { DeviceStatus } from './types.js';

interface AccessConfig {
  url: string;
  client_id: string;
  username: string;
  password: string;
  source_topic?: { device?: string };
  expire_time?: number;
}

export interface MqttUpdate {
  deviceId: string;
  online?: boolean;
  status?: DeviceStatus[];
  renamed?: boolean;
  name?: string;
}

const ACCESS_CONFIG_PATH = '/v1.0/iot-03/open-hub/access-config';
const MIN_RENEW_MS = 300_000;
const DEFAULT_RENEW_MS = 3_600_000;
const RETRY_MS = 300_000;
const GCM_TAG_LENGTH = 16;
const RENAME_CODES = ['nameUpdate', 'deviceNameUpdate'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAccessConfig(value: unknown): value is AccessConfig {
  if (!isRecord(value) || typeof value['url'] !== 'string'
    || typeof value['client_id'] !== 'string'
    || typeof value['username'] !== 'string'
    || typeof value['password'] !== 'string'
    || !isRecord(value['source_topic'])) {
    return false;
  }
  return typeof value['source_topic']['device'] === 'string';
}

function decryptGcm(raw: Buffer, key: Buffer, t: number): string | undefined {
  if (raw.length < 4 + GCM_TAG_LENGTH) {
    return undefined;
  }
  const ivLength = raw.readUInt32BE(0);
  if (ivLength < 8 || ivLength > 32 || raw.length < 4 + ivLength + GCM_TAG_LENGTH) {
    return undefined;
  }
  const iv = raw.subarray(4, 4 + ivLength);
  const body = raw.subarray(4 + ivLength, raw.length - GCM_TAG_LENGTH);
  const tag = raw.subarray(raw.length - GCM_TAG_LENGTH);
  const aadCandidates: (Buffer | undefined)[] = [undefined];
  if (Number.isSafeInteger(t) && t >= 0 && t <= 0xffffffffffff) {
    const timestamp = Buffer.alloc(6);
    timestamp.writeUIntBE(t, 0, 6);
    aadCandidates.push(Buffer.from(String(t)), timestamp);
  }
  for (const aad of aadCandidates) {
    try {
      const decipher = createDecipheriv('aes-128-gcm', key, iv);
      decipher.setAuthTag(tag);
      if (aad) {
        decipher.setAAD(aad);
      }
      return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
    } catch {
      continue;
    }
  }
  return undefined;
}

function decryptEcb(raw: Buffer, key: Buffer): string | undefined {
  try {
    const decipher = createDecipheriv('aes-128-ecb', key, null);
    return Buffer.concat([decipher.update(raw), decipher.final()]).toString('utf8');
  } catch {
    return undefined;
  }
}

export function decryptPayload(data: string, password: string, t: number): string | undefined {
  const key = Buffer.from(password.slice(8, 24), 'utf8');
  if (key.length !== 16) {
    return undefined;
  }
  const raw = Buffer.from(data, 'base64');
  return decryptGcm(raw, key, t) ?? decryptEcb(raw, key);
}

function parseStatus(value: unknown): DeviceStatus[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const result: DeviceStatus[] = [];
  for (const item of value as unknown[]) {
    if (!isRecord(item) || typeof item['code'] !== 'string') {
      continue;
    }
    const entry = item['value'];
    if (typeof entry === 'string' || (typeof entry === 'number' && Number.isFinite(entry)) || typeof entry === 'boolean') {
      result.push({ code: item['code'], value: entry });
    }
  }
  return result;
}

/** Name change message. The new name is optional: without it the platform reads the device list again. */
export function parseRename(deviceId: string, inner: Record<string, unknown>): MqttUpdate | undefined {
  const code = inner['bizCode'];
  if (typeof code !== 'string' || !RENAME_CODES.includes(code)) {
    return undefined;
  }
  const data = inner['bizData'];
  const name = isRecord(data) && typeof data['name'] === 'string' ? data['name'].trim() : '';
  return name.length > 0 ? { deviceId, renamed: true, name } : { deviceId, renamed: true };
}

/** Decrypts a message. Undefined if that is not possible. */
function openMessage(raw: string, password: string): { protocol: unknown; inner: Record<string, unknown> } | undefined {
  let outer: unknown;
  try {
    outer = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(outer) || typeof outer['data'] !== 'string') {
    return undefined;
  }
  const protocol = outer['protocol'];
  const t = typeof outer['t'] === 'number' ? outer['t'] : 0;
  const plain = decryptPayload(outer['data'], password, t);
  if (plain === undefined) {
    return undefined;
  }
  let inner: unknown;
  try {
    inner = JSON.parse(plain);
  } catch {
    return undefined;
  }
  return isRecord(inner) ? { protocol, inner } : undefined;
}

export function parseMessage(raw: string, password: string): MqttUpdate | undefined {
  const message = openMessage(raw, password);
  if (!message) {
    return undefined;
  }
  const { protocol, inner } = message;
  const deviceId = inner['devId'];
  if (typeof deviceId !== 'string') {
    return undefined;
  }
  if (protocol === 4) {
    const status = parseStatus(inner['status']);
    return status.length > 0 ? { deviceId, status } : undefined;
  }
  if (protocol === 20) {
    if (inner['bizCode'] === 'online' || inner['bizCode'] === 'offline') {
      return { deviceId, online: inner['bizCode'] === 'online' };
    }
    return parseRename(deviceId, inner);
  }
  return undefined;
}

/**
 * True if a message that was not used may stand for a change that the plugin does not know, for example a new device.
 * A status message whose data points all come without a code does not count: the status list of the cloud leaves them out too.
 */
export function mayHideChange(raw: string, password: string): boolean {
  const message = openMessage(raw, password);
  const status = message?.inner['status'];
  if (message?.protocol !== 4 || !Array.isArray(status)) {
    return true;
  }
  return (status as unknown[]).some(entry => isRecord(entry) && typeof entry['code'] === 'string');
}

/** Short reason why a message was not used. It names the kind of message only, never its values. */
export function describeIgnored(raw: string, password: string): string {
  let outer: unknown;
  try {
    outer = JSON.parse(raw);
  } catch {
    return 'not JSON';
  }
  if (!isRecord(outer) || typeof outer['data'] !== 'string') {
    return 'no data field';
  }
  const protocol = typeof outer['protocol'] === 'number' ? `protocol ${String(outer['protocol'])}` : 'unknown protocol';
  const t = typeof outer['t'] === 'number' ? outer['t'] : 0;
  const plain = decryptPayload(outer['data'], password, t);
  if (plain === undefined) {
    return `${protocol}, could not be decrypted`;
  }
  let inner: unknown;
  try {
    inner = JSON.parse(plain);
  } catch {
    return `${protocol}, content is not JSON`;
  }
  if (!isRecord(inner)) {
    return `${protocol}, unexpected content`;
  }
  const fields = Object.keys(inner)
    .filter(key => /^[A-Za-z0-9_]{1,24}$/.test(key) && key !== 'devId')
    .slice(0, 8)
    .join(', ');
  const status = inner['status'];
  const entryFields =
    Array.isArray(status) && isRecord(status[0])
      ? `; status entry fields: ${Object.keys(status[0]).filter(key => /^[A-Za-z0-9_]{1,24}$/.test(key)).slice(0, 8).join(', ')}`
      : '';
  const biz = typeof inner['bizCode'] === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(inner['bizCode']) ? `; bizCode ${inner['bizCode']}` : '';
  return `${protocol}, fields: ${fields.length > 0 ? fields : 'none'}${entryFields}${biz}`;
}

const IGNORED_LOG_MS = 60_000;

export class TuyaMqtt {
  private ignoredCount = 0;
  private ignoredLoggedAt = 0;
  private client: MqttClient | undefined;
  private renewTimer: NodeJS.Timeout | undefined;
  private stopped = false;
  private generation = 0;
  private announced = false;
  /** Reason of the last failed renewal, so that the same reason is not repeated in the log every five minutes. */
  private failure: string | undefined;
  /** The access of the present connection could not be renewed. */
  private outdated = false;
  /** Tuya confirmed the subscription of this connection. */
  private subscribed = false;
  /** At least one message was understood since the last start, so live updates really arrive. */
  private received = false;
  /** Changes may have been missed since the last complete status update. */
  private gap = true;
  /** Counts the gaps, to notice one that happens while the status is being read. */
  private gaps = 0;

  constructor(
    private readonly cloud: TuyaApi,
    private readonly log: Log,
    private readonly onUpdate: (update: MqttUpdate) => void,
    private readonly connectClient: typeof connect = connect,
  ) {}

  /** True while live updates are known to arrive without a gap. Then the devices have to be read much less often. */
  get live(): boolean {
    return this.received && !this.gap;
  }

  /** Call it before the status of all devices is read, and the function that it returns afterwards. Then nothing is missing any more, unless there was a new gap in between. */
  catchUp(): () => void {
    const { subscribed, gaps } = this;
    return () => {
      if (subscribed && gaps === this.gaps) {
        this.gap = false;
      }
    };
  }

  private noteGap(): void {
    this.gap = true;
    this.gaps += 1;
  }

  async start(): Promise<void> {
    this.stopped = false;
    const generation = ++this.generation;
    const res = await this.cloud.post<AccessConfig>(ACCESS_CONFIG_PATH, {
      uid: this.cloud.uid,
      link_id: `ha-${randomUUID().slice(0, 8)}`,
      link_type: 'mqtt',
      topics: 'device',
      msg_encrypted_version: '2.0',
    }, true);
    if (this.stopped || generation !== this.generation) {
      return;
    }
    if (!res.success) {
      this.renewalFailed(`code ${res.code}: ${res.msg}`);
      return;
    }
    const config: unknown = res.result;
    if (!isAccessConfig(config)) {
      this.renewalFailed('incomplete MQTT configuration from Tuya');
      return;
    }
    const topic = config.source_topic?.device;
    const url = config.url.replace(/^ssl:/, 'mqtts:');
    if (!topic || !url.startsWith('mqtts://')) {
      this.renewalFailed('unexpected MQTT configuration from Tuya');
      return;
    }
    // The old connection stays until here, so that a failed renewal does not end the live updates.
    this.closeClient();
    this.open(config, url, topic);
    const ttl = typeof config.expire_time === 'number' ? (config.expire_time - 120) * 1000 : DEFAULT_RENEW_MS;
    this.schedule(Math.max(MIN_RENEW_MS, ttl));
  }

  /** No new access from Tuya. A connection that still works is kept until it drops. Its access is about to expire, so it does not reconnect. */
  private renewalFailed(reason: string): void {
    this.outdated = true;
    const write = (message: string): void => {
      if (reason === this.failure) {
        this.log.debug(message, reason);
      } else {
        this.log.warn(message, reason);
      }
    };
    if (this.subscribed) {
      write('Live updates could not be renewed (%s). The present connection stays as long as it works.');
    } else {
      this.closeClient();
      write('Live updates unavailable (%s). Falling back to polling.');
    }
    this.failure = reason;
    this.schedule(RETRY_MS);
  }

  stop(): void {
    this.stopped = true;
    this.generation += 1;
    if (this.renewTimer) {
      clearTimeout(this.renewTimer);
      this.renewTimer = undefined;
    }
    this.closeClient();
  }

  private schedule(delayMs: number): void {
    if (this.stopped) {
      return;
    }
    if (this.renewTimer) {
      clearTimeout(this.renewTimer);
    }
    this.renewTimer = setTimeout(() => {
      if (this.stopped) {
        return;
      }
      this.start().catch((error: unknown) => {
        if (!this.stopped) {
          this.renewalFailed(error instanceof Error ? error.message : String(error));
        }
      });
    }, delayMs);
    this.renewTimer.unref();
  }

  private closeClient(): void {
    const client = this.client;
    this.client = undefined;
    this.outdated = false;
    this.subscribed = false;
    this.received = false;
    this.noteGap();
    client?.end(true);
  }

  private open(config: AccessConfig, url: string, topic: string): void {
    const client = this.connectClient(url, {
      clientId: config.client_id,
      username: config.username,
      password: config.password,
      keepalive: 60,
      reconnectPeriod: 10_000,
    });
    this.client = client;
    client.on('connect', () => {
      if (this.client !== client || this.stopped) return;
      client.subscribe(topic, error => {
        if (this.client !== client || this.stopped) return;
        if (error) {
          this.log.warn('Live updates: subscribe failed: %s', error.message);
          return;
        }
        this.subscribed = true;
        this.failure = undefined;
        if (!this.announced) {
          this.log.info('Live updates connected (MQTT).');
          this.announced = true;
        } else {
          this.log.debug('Live updates reconnected.');
        }
      });
    });
    client.on('message', (_topic, payload) => {
      if (this.client !== client || this.stopped) return;
      const update = parseMessage(payload.toString('utf8'), config.password);
      if (update) {
        this.received = true;
        this.onUpdate(update);
      } else {
        if (mayHideChange(payload.toString('utf8'), config.password)) {
          this.noteGap();
        }
        this.ignoredCount += 1;
        const now = Date.now();
        if (now - this.ignoredLoggedAt >= IGNORED_LOG_MS) {
          this.log.debug(
            'Live updates: %d message(s) not used (last one: %s).',
            this.ignoredCount,
            describeIgnored(payload.toString('utf8'), config.password),
          );
          this.ignoredCount = 0;
          this.ignoredLoggedAt = now;
        }
      }
    });
    client.on('error', error => {
      if (this.client !== client || this.stopped) return;
      this.log.debug('Live updates: %s', error.message);
    });
    client.on('close', () => {
      if (this.client !== client || this.stopped) return;
      this.subscribed = false;
      this.noteGap();
      this.log.debug('Live updates: connection closed.');
      if (this.outdated) {
        this.closeClient();
      }
    });
  }
}
