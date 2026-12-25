import type { TuyaApi } from './api.js';
import { localKeyValid } from './local.js';

interface RawDetails {
  local_key?: unknown;
}

/** Tuya masks a key by replacing its end with four stars. */
const MASK = '****';

/** Returns the key if it has 16 characters and is not masked, otherwise undefined. A star inside a key is allowed. */
export function usableKey(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const key = value.trim();
  if (key.endsWith(MASK)) {
    return undefined;
  }
  return localKeyValid(key) ? key : undefined;
}

/** Reads the local key of a device from the Tuya Cloud. The key is never logged. */
export async function fetchLocalKey(api: TuyaApi, deviceId: string): Promise<string | undefined> {
  const res = await api.get<RawDetails>(`/v1.0/devices/${encodeURIComponent(deviceId)}`);
  if (!res.success) {
    throw new Error(`Tuya Cloud request failed (code ${res.code}): ${res.msg}`);
  }
  return usableKey(res.result?.local_key);
}

/** A connection that failed this often in a row may have an old key. */
export const KEY_RECHECK_FAILURES = 3;
/** The key is read again at most this often. */
export const KEY_RECHECK_MS = 3_600_000;

/** True if the key that the plugin read from the Tuya Cloud should be read again: the connection keeps failing and the last check is a while ago. */
export function shouldRecheckKey(failedAttempts: number, connected: boolean, checkedAt: number, now: number): boolean {
  return !connected && failedAttempts >= KEY_RECHECK_FAILURES && now - checkedAt >= KEY_RECHECK_MS;
}
