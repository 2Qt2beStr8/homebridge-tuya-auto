import type { SchemaEntry } from './tuya/types.js';

export const VALVE_DEFAULT_SECONDS = 600;
export const VALVE_MAX_SECONDS = 3600;
/** Shortest duration that the plugin offers in the Home app, and the step between durations. A shorter value from elsewhere is kept, see clampDuration. */
export const VALVE_MIN_SECONDS = 60;
/** A status update that says "off" right after the valve was opened is probably old. */
export const VALVE_GRACE_MS = 5_000;
export const VALVE_OFF_ATTEMPTS = 10;
export const VALVE_RETRY_MS = 30_000;

const VALVE_CATEGORIES = ['sfkzq', 'ggq'];

/** An entry under Single devices decides. Without an entry, water valves and irrigators are shown as valves. */
export function wantsValve(shownAs: string | undefined, category: string): boolean {
  if (shownAs === 'valve') {
    return true;
  }
  if (shownAs === 'switch') {
    return false;
  }
  return VALVE_CATEGORIES.includes(category);
}

/** HomeKit may send 0 for no timer. The valve always gets a limit, so a pump never runs without one. */
export function clampDuration(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return VALVE_DEFAULT_SECONDS;
  }
  return Math.min(VALVE_MAX_SECONDS, Math.max(1, Math.round(value)));
}

/** A stored duration that is longer than the device can run is cut to the longest run time. */
export function limitStoredDuration(stored: number, longest: number): number {
  return stored > longest ? longest : stored;
}

export function remainingSeconds(endsAt: number | undefined, now: number): number {
  if (endsAt === undefined) {
    return 0;
  }
  return Math.min(VALVE_MAX_SECONDS, Math.max(0, Math.ceil((endsAt - now) / 1000)));
}

export interface Countdown {
  code: string;
  unitSeconds: number;
  max: number;
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A countdown, or the run time of a pump that is called Duration. */
function isCountdownCode(code: string): boolean {
  return code.startsWith('countdown') || code.toLowerCase() === 'duration';
}

/**
 * The schema without the run time that is called Duration. The plugin writes that run time before it switches the device on,
 * so the valve must not write it a second time as a countdown afterwards. The device does not accept it that way.
 */
export function withoutPresetRunTime<T extends { code: string }>(schema: T[]): T[] {
  return schema.filter(item => item.code.toLowerCase() !== 'duration');
}

/**
 * The countdown of the device that belongs to a switch, for example countdown_1 for switch_1. It switches the device off by itself.
 * A device with a single switch and a single countdown is matched even if the countdown is not numbered like the switch.
 * The same holds for a run time called Duration. It is a preset that the device uses at the next start.
 */
export function countdownFor(schema: SchemaEntry[], switchCode: string): Countdown | undefined {
  const exact = switchCode.replace('switch', 'countdown');
  if (exact === switchCode) {
    return undefined;
  }
  const writable = schema.filter(item => isCountdownCode(item.code) && item.type === 'Integer' && (item.mode === 'rw' || item.mode === 'wo'));
  const switches = schema.filter(item => item.code.startsWith('switch'));
  const onlySwitch = switches.length === 1 && switches[0]?.code === switchCode;
  const entry = writable.find(item => item.code === exact) ?? (onlySwitch && writable.length === 1 ? writable[0] : undefined);
  if (!entry || num(entry.property['scale'], 0) !== 0) {
    return undefined;
  }
  const rawUnit = entry.property['unit'];
  const unit = typeof rawUnit === 'string' ? rawUnit.toLowerCase() : 's';
  let unitSeconds: number | undefined;
  if (unit === 's' || unit === '') {
    unitSeconds = 1;
  } else if (unit === 'min' || unit === 'm') {
    unitSeconds = 60;
  }
  if (unitSeconds === undefined) {
    return undefined;
  }
  return { code: entry.code, unitSeconds, max: num(entry.property['max'], 86_400) };
}

/** Value for the countdown, or undefined if the device cannot count that long. */
export function countdownValue(countdown: Countdown, seconds: number): number | undefined {
  if (seconds > countdown.max * countdown.unitSeconds) {
    return undefined;
  }
  return Math.max(1, Math.ceil(seconds / countdown.unitSeconds));
}
