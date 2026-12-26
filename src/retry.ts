import { CLOCK_ERROR_CODE, LOGIN_HINTS } from './tuya/api.js';
import { TuyaCloudError } from './tuya/devices.js';

export type FailureKind = 'temporary' | 'credentials';

/** Waiting times after a failed start. A network problem is tried again soon, then more and more slowly. */
const TEMPORARY_DELAYS_MS = [30_000, 60_000, 120_000, 300_000, 600_000];
const LONGEST_DELAY_MS = 600_000;
/** After a login that Tuya refuses, the plugin tries rarely. A corrected account or cloud project then works without a restart of Homebridge, and Tuya does not see a flood of logins. */
export const CREDENTIALS_DELAY_MS = 900_000;

export function nextDelay(kind: FailureKind, attempt: number): number {
  if (kind === 'credentials') {
    return CREDENTIALS_DELAY_MS;
  }
  const wanted = Number.isFinite(attempt) ? Math.floor(attempt) : 1;
  const index = Math.min(Math.max(wanted, 1), TEMPORARY_DELAYS_MS.length) - 1;
  return TEMPORARY_DELAYS_MS[index] ?? LONGEST_DELAY_MS;
}

/** Text for the log: how long the plugin waits until the next attempt. */
export function formatWait(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return seconds < 120 ? `${seconds} seconds` : `${Math.round(seconds / 60)} minutes`;
}

/**
 * Codes that Tuya answers to a wrong account or project, and all codes that are not known, are tried again slowly.
 * A network error (-1) and an HTTP error status (400 to 599) are tried again soon.
 * So is a wrong clock: after a power cut it is often corrected within a minute or two.
 */
export function loginFailureKind(code: number): FailureKind {
  if (Object.hasOwn(LOGIN_HINTS, code)) {
    return 'credentials';
  }
  return code === -1 || code === CLOCK_ERROR_CODE || (code >= 400 && code < 600) ? 'temporary' : 'credentials';
}

export function errorKind(error: unknown): FailureKind {
  return error instanceof TuyaCloudError ? loginFailureKind(error.code) : 'temporary';
}

/** One start at a time, and no start after a start has worked. */
export class RetryPlan {
  private running = false;
  private done = false;
  private attempt = 0;

  /** True if a start may begin now. */
  begin(): boolean {
    if (this.running || this.done) {
      return false;
    }
    this.running = true;
    return true;
  }

  succeeded(): void {
    this.running = false;
    this.done = true;
    this.attempt = 0;
  }

  /** Returns how long to wait until the next start. */
  failed(kind: FailureKind): number {
    this.running = false;
    this.attempt += 1;
    return nextDelay(kind, this.attempt);
  }
}
