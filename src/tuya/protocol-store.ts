import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { FoundProtocol } from './local.js';

function isFound(value: unknown): value is FoundProtocol {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { version, plain } = value as Record<string, unknown>;
  return (version === '3.3' || version === '3.4' || version === '3.5') && typeof plain === 'boolean';
}

/**
 * Remembers in a small file which protocol a device speaks in the local network, so the search for it is not needed after every start.
 * The file holds device IDs and protocols, no keys. Without it the plugin works too, it only searches again.
 */
export class ProtocolStore {
  constructor(
    private readonly file: string,
    private readonly onError: (message: string) => void,
  ) {}

  get(deviceId: string): FoundProtocol | undefined {
    return this.read().get(deviceId);
  }

  set(deviceId: string, found: FoundProtocol): void {
    const all = this.read();
    const known = all.get(deviceId);
    if (known?.version === found.version && known.plain === found.plain) {
      return;
    }
    all.set(deviceId, { version: found.version, plain: found.plain });
    this.write(all);
  }

  forget(deviceId: string): void {
    const all = this.read();
    if (all.delete(deviceId)) {
      this.write(all);
    }
  }

  /** The file is read every time, because another bridge with this plugin may have written to it. */
  private read(): Map<string, FoundProtocol> {
    const all = new Map<string, FoundProtocol>();
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      if (typeof parsed === 'object' && parsed !== null) {
        for (const [id, value] of Object.entries(parsed)) {
          if (isFound(value)) {
            all.set(id, value);
          }
        }
      }
    } catch {
      // Missing or damaged: nothing is known yet. The next write creates it again.
    }
    return all;
  }

  private write(all: Map<string, FoundProtocol>): void {
    const temporary = `${this.file}.${process.pid}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(Object.fromEntries(all), null, 2), { mode: 0o600 });
      renameSync(temporary, this.file);
    } catch (error) {
      this.onError(error instanceof Error ? error.message : String(error));
    }
  }
}
