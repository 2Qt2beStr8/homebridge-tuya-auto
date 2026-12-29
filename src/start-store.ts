import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { readEntries, writeEntries } from './json-file.js';
import type { SchemaEntry, TuyaDevice } from './tuya/types.js';

export const START_FILE = 'tuya-auto-start.json';
const FORMAT = 1;
const CIPHER = 'aes-256-gcm';
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** The account settings. Only with the same ones the stored data can be read again. */
export interface StartSecrets {
  accessId: string;
  accessKey: string;
  username: string;
  password: string;
  /** The bridge, because two bridges may use the same account with other settings. */
  bridge: string;
}

/** What the plugin needs to start with the local connection only. The state of a device is not kept, because it would be old. */
export interface StartData {
  devices: TuyaDevice[];
  /** Data point numbers that Tuya told, by device. */
  dpIds: Map<string, Map<string, number>>;
  /** Local keys that were read from the Tuya Cloud, by device. */
  keys: Map<string, string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSchemaEntry(value: unknown): value is SchemaEntry {
  return isRecord(value) && typeof value['code'] === 'string' && typeof value['mode'] === 'string' && typeof value['type'] === 'string' && isRecord(value['property']);
}

function readDevice(value: unknown): TuyaDevice | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { id, name, category, productId, productName, schema } = value;
  if (typeof id !== 'string' || typeof name !== 'string' || typeof category !== 'string' || typeof productId !== 'string' || typeof productName !== 'string' || !Array.isArray(schema) || !schema.every(isSchemaEntry)) {
    return undefined;
  }
  return { id, name, category, online: false, productId, productName, ownerId: '', schema, status: [] };
}

function entriesOf(value: unknown): [string, unknown][] {
  return isRecord(value) ? Object.entries(value) : [];
}

function toText(data: StartData): string {
  return JSON.stringify({
    devices: data.devices.map(({ id, name, category, productId, productName, schema }) => ({ id, name, category, productId, productName, schema })),
    dpIds: Object.fromEntries([...data.dpIds].map(([id, ids]) => [id, Object.fromEntries(ids)])),
    keys: Object.fromEntries(data.keys),
  });
}

function fromText(text: string): StartData | undefined {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed) || !Array.isArray(parsed['devices'])) {
    return undefined;
  }
  const devices = parsed['devices'].map(readDevice).filter(device => device !== undefined);
  const dpIds = new Map(entriesOf(parsed['dpIds']).map(([id, ids]) => [id, new Map(entriesOf(ids).filter((entry): entry is [string, number] => typeof entry[1] === 'number'))]));
  const keys = new Map(entriesOf(parsed['keys']).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  return devices.length > 0 ? { devices, dpIds, keys } : undefined;
}

/**
 * Keeps what is needed for a start without the Tuya Cloud in a file in the Homebridge storage folder.
 * The content is encrypted, because it holds the local keys. The key for it is made from the Access Secret and the app password,
 * which are only in the settings of Homebridge. So the file alone is of no use, for example in a backup or when someone posts it.
 */
export class StartStore {
  private readonly id: string;
  private readonly secret: string;
  private written: string | undefined;

  constructor(
    private readonly file: string,
    secrets: StartSecrets,
    private readonly onError: (message: string) => void,
  ) {
    this.id = createHash('sha256').update(JSON.stringify([secrets.accessId, secrets.username, secrets.bridge])).digest('hex').slice(0, 16);
    this.secret = JSON.stringify([secrets.accessKey, secrets.password]);
  }

  /** Undefined if nothing was kept, or if it was kept with other account settings. */
  read(): StartData | undefined {
    const entry = readEntries(this.file).find(([id]) => id === this.id)?.[1];
    if (!isRecord(entry) || entry['format'] !== FORMAT) {
      return undefined;
    }
    const [salt, iv, tag, data] = ['salt', 'iv', 'tag', 'data'].map(name => Buffer.from(typeof entry[name] === 'string' ? entry[name] : '', 'base64'));
    if (!salt || !iv || !data || tag?.length !== TAG_BYTES) {
      return undefined;
    }
    try {
      const decipher = createDecipheriv(CIPHER, this.key(salt), iv, { authTagLength: TAG_BYTES });
      decipher.setAAD(Buffer.from(this.id));
      decipher.setAuthTag(tag);
      return fromText(Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8'));
    } catch {
      return undefined;
    }
  }

  /** Does nothing if nothing has changed since the last time. */
  write(data: StartData): void {
    const text = toText(data);
    if (text === this.written) {
      return;
    }
    const salt = randomBytes(SALT_BYTES);
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(CIPHER, this.key(salt), iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(this.id));
    const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    const entry = { format: FORMAT, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: encrypted.toString('base64') };
    if (writeEntries(this.file, new Map<string, unknown>(readEntries(this.file)).set(this.id, entry), this.onError)) {
      this.written = text;
    }
  }

  /** Removes what was kept, for example after the local connection was turned off. */
  clear(): void {
    const all = new Map<string, unknown>(readEntries(this.file));
    if (all.delete(this.id)) {
      writeEntries(this.file, all, this.onError);
    }
    this.written = undefined;
  }

  private key(salt: Buffer): Buffer {
    return Buffer.from(hkdfSync('sha256', this.secret, salt, 'homebridge-tuya-auto start', KEY_BYTES));
  }
}
