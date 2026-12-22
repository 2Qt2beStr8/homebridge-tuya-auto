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
  return res.success ? usableKey(res.result?.local_key) : undefined;
}
