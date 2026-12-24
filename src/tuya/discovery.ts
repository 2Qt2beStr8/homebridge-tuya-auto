import crypto from 'node:crypto';
import dgram from 'node:dgram';
import net from 'node:net';
import type { Log } from './api.js';
import { decrypt, parseFrames35, readPayload35 } from './local.js';

/** Tuya devices announce themselves in the local network with a message that is encrypted with this fixed key. */
export const UDP_KEY = crypto.createHash('md5').update('yGAdlopoPVldABfn').digest();
const PORTS = [6666, 6667];
const PREFIX = 0x000055aa;
const PREFIX_35 = 0x00006699;
const MINIMUM_BYTES = 28;

export interface Broadcast {
  id: string;
  ip: string;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function parseJson(data: Buffer): Record<string, unknown> | undefined {
  try {
    return asRecord(JSON.parse(data.toString('utf8')));
  } catch {
    return undefined;
  }
}

function asBroadcast(message: Record<string, unknown> | undefined): Broadcast | undefined {
  const id = message?.['gwId'];
  const ip = message?.['ip'];
  return typeof id === 'string' && typeof ip === 'string' && net.isIPv4(ip) ? { id, ip } : undefined;
}

/** Reads the announcement of a device: its ID and its IP address. */
export function parseBroadcast(message: Buffer): Broadcast | undefined {
  if (message.length < MINIMUM_BYTES) {
    return undefined;
  }
  const prefix = message.readUInt32BE(0);
  if (prefix === PREFIX_35) {
    for (const packet of parseFrames35(message, UDP_KEY).packets) {
      const found = packet.valid ? asBroadcast(readPayload35(packet.payload)) : undefined;
      if (found) {
        return found;
      }
    }
    return undefined;
  }
  if (prefix !== PREFIX) {
    return undefined;
  }
  const payload = message.subarray(16, message.length - 8);
  for (const offset of [0, 4]) {
    const body = payload.subarray(offset);
    const plain = asBroadcast(parseJson(body));
    if (plain) {
      return plain;
    }
    try {
      const found = asBroadcast(parseJson(decrypt(UDP_KEY, body)));
      if (found) {
        return found;
      }
    } catch {
      /* try the next offset */
    }
  }
  return undefined;
}

/** Listens for the announcements of Tuya devices and tells the IP address of a device when it is heard. */
export class Discovery {
  private readonly sockets: dgram.Socket[] = [];
  private readonly seen = new Map<string, string>();
  private readonly watchers = new Map<string, ((ip: string) => void)[]>();
  private moved: ((deviceId: string, ip: string) => boolean) | undefined;

  constructor(private readonly log: Log) {}

  /**
   * Calls back when a device that was heard before announces itself at a different IP address.
   * If the callback returns false, the new address could not be used yet. It is offered again at the next announcement.
   */
  onMoved(callback: (deviceId: string, ip: string) => boolean): void {
    this.moved = callback;
  }

  start(): void {
    for (const port of PORTS) {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      socket.on('error', (error: Error) => {
        this.log.warn('Could not listen on UDP port %d to search for devices: %s. Enter the IP address of the device in the settings instead.', port, error.message);
        try {
          socket.close();
        } catch {
          /* already closed */
        }
      });
      socket.on('message', (message: Buffer) => {
        this.handle(message);
      });
      socket.bind(port);
      this.sockets.push(socket);
    }
  }

  /** Drops remembered IPs and pending watchers for devices no longer present in Tuya. */
  forgetMissing(currentIds: ReadonlySet<string>): void {
    for (const id of this.seen.keys()) {
      if (!currentIds.has(id)) {
        this.seen.delete(id);
      }
    }
    for (const id of this.watchers.keys()) {
      if (!currentIds.has(id)) {
        this.watchers.delete(id);
      }
    }
  }

  /** Calls back once with the IP address of the device, as soon as it is heard. */
  watch(deviceId: string, found: (ip: string) => void): () => void {
    const ip = this.seen.get(deviceId);
    if (ip) {
      found(ip);
      return () => {};
    }
    this.watchers.set(deviceId, [...(this.watchers.get(deviceId) ?? []), found]);
    return () => {
      const callbacks = this.watchers.get(deviceId);
      if (!callbacks) {
        return;
      }
      const remaining = callbacks.filter(callback => callback !== found);
      if (remaining.length === 0) {
        this.watchers.delete(deviceId);
      } else {
        this.watchers.set(deviceId, remaining);
      }
    };
  }

  stop(): void {
    for (const socket of this.sockets) {
      try {
        socket.close();
      } catch {
        /* already closed */
      }
    }
    this.sockets.length = 0;
    this.watchers.clear();
    this.moved = undefined;
    this.seen.clear();
  }

  private handle(message: Buffer): void {
    const found = parseBroadcast(message);
    if (!found) {
      return;
    }
    const before = this.seen.get(found.id);
    const refused = before !== undefined && before !== found.ip && this.moved?.(found.id, found.ip) === false;
    if (!refused) {
      this.seen.set(found.id, found.ip);
    }
    const callbacks = this.watchers.get(found.id);
    if (callbacks) {
      this.watchers.delete(found.id);
      for (const callback of callbacks) {
        callback(found.ip);
      }
    }
  }
}
