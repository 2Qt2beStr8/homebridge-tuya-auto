import { VALVE_GRACE_MS, VALVE_OFF_ATTEMPTS, VALVE_RETRY_MS } from './valve.js';

/** After ten quick attempts to switch the device off, the plugin keeps trying every five minutes. */
export const VALVE_RETRY_SLOW_MS = 300_000;

/** Where the plugin keeps its shutdown data: the context of the cached accessory. */
export type ShutdownContext = Record<string, unknown>;

export interface Shutdown {
  /** When the valve has to be switched off. Undefined if no end time is stored. */
  endsAt: number | undefined;
  /** True while an order to switch the device off is open, until the device has confirmed it. */
  offPending: boolean;
}

export interface PersistResult {
  ok: boolean;
  error?: string;
}

export type ResumeAction = 'resume' | 'turn-off' | 'drop';

export interface ResumeInput {
  endsAt: number | undefined;
  offPending: boolean;
  /** Last known state of the switch. Undefined if it is not known. */
  on: boolean | undefined;
  now: number;
}

/** Wait before the next attempt to switch the device off. The number of the attempt starts at 1. */
export function offRetryDelay(attempt: number): number {
  return attempt < VALVE_OFF_ATTEMPTS ? VALVE_RETRY_MS : VALVE_RETRY_SLOW_MS;
}

/**
 * What to do with a stored shutdown after a start of Homebridge. The first rule that fits decides:
 * 1. The end time is reached: switch off, whatever the state of the device says.
 * 2. An order to switch off is open: switch off, unless the device says it is off.
 * 3. No end time is stored, or the device says it is off: nothing to do.
 * 4. Otherwise the timer continues, also if the state of the device is not known.
 */
export function resumeAction(input: ResumeInput): ResumeAction {
  const { endsAt, offPending, on, now } = input;
  if (endsAt !== undefined && endsAt <= now) {
    return 'turn-off';
  }
  if (offPending) {
    return on === false ? 'drop' : 'turn-off';
  }
  if (endsAt === undefined || on === false) {
    return 'drop';
  }
  return 'resume';
}

function endKey(code: string): string {
  return `valveEnd:${code}`;
}

function offKey(code: string): string {
  return `valveOff:${code}`;
}

export function readShutdown(context: ShutdownContext, code: string): Shutdown {
  const end = context[endKey(code)];
  return {
    endsAt: typeof end === 'number' && Number.isFinite(end) ? end : undefined,
    offPending: typeof context[offKey(code)] === 'number',
  };
}

/** Marks the order to switch off as open. The end time stays stored. */
export function markOffPending(context: ShutdownContext, code: string, now: number): void {
  context[offKey(code)] = now;
}

export function clearShutdown(context: ShutdownContext, code: string): void {
  context[endKey(code)] = undefined;
  context[offKey(code)] = undefined;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Runs a save and reports if it worked. A save that throws is never passed on, and never counts as saved. */
export function tryPersist(save: () => void): PersistResult {
  try {
    save();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: describeError(error) };
  }
}

/**
 * Replaces the stored shutdown by a new end time. The new data is written and saved first.
 * If the save fails, the old end time and the open order are restored, so a restart still switches the device off.
 */
export function replaceShutdown(context: ShutdownContext, code: string, endsAt: number, save: () => void): PersistResult {
  const before = { end: context[endKey(code)], off: context[offKey(code)] };
  context[endKey(code)] = endsAt;
  context[offKey(code)] = undefined;
  const result = tryPersist(save);
  if (!result.ok) {
    context[endKey(code)] = before.end;
    context[offKey(code)] = before.off;
  }
  return result;
}

/** Marks the order to switch off as open and saves it. The mark stays in memory even if the save fails. */
export function saveOffPending(context: ShutdownContext, code: string, now: number, save: () => void): PersistResult {
  markOffPending(context, code, now);
  return tryPersist(save);
}

/** Warning if the run time of the device could not be set. The device then runs with its own preset run time. */
export function runTimeFailureMessage(name: string, code: string, reason: string, deviceMaxSeconds: number, valveSeconds: number): string {
  return `${name}: the run time of the device (${code}) could not be set: ${reason}. The device runs with its own preset run time, which is at most ${deviceMaxSeconds} seconds. The timer of the plugin switches it off after ${valveSeconds} seconds.`;
}

/** Error if the shutdown could not be saved. Without the save, a restart of Homebridge forgets the timer. */
export function restartProtectionMessage(name: string, reason: string): string {
  return `${name}: the restart protection of the valve could not be saved (${reason}). If Homebridge restarts while the valve is open, the plugin cannot switch it off by itself. The run time of the device still applies.`;
}

/**
 * Counts the runs of every switch. An attempt to switch off remembers the number of its run.
 * If a new run has started in the meantime, the attempt is out of date and must not touch the new run.
 * A command to switch on starts its run before it sends anything, so an older attempt to switch off is out of date from then on.
 */
export class RunCounter {
  private readonly counts = new Map<string, number>();

  current(key: string): number {
    return this.counts.get(key) ?? 0;
  }

  /** Starts a new run and returns its number. */
  next(key: string): number {
    const value = this.current(key) + 1;
    this.counts.set(key, value);
    return value;
  }

  isCurrent(key: string, run: number): boolean {
    return this.current(key) === run;
  }
}

/** After the Tuya Cloud accepted the command to turn off, the plugin waits this long before it asks for the state of the device. */
export const VALVE_VERIFY_MS = 8_000;

/** How a command was delivered. 'local': the device itself confirmed it. 'cloud': the Tuya Cloud only accepted it. */
export type Delivery = 'local' | 'cloud';

/** A data point as read from the Tuya Cloud. Only the code and the value matter here. */
export interface Reading {
  code: string;
  value: unknown;
}

/** The value of a switch in a list of data points. Undefined if the entry is missing or its value is not true or false. */
export function switchReading(status: readonly Reading[], code: string): boolean | undefined {
  const entry = status.find(item => item.code === code);
  return typeof entry?.value === 'boolean' ? entry.value : undefined;
}

export type OffOutcome = 'confirmed' | 'unconfirmed' | 'stale';

/** The steps of one attempt to turn off. The accessory provides them, tests use fakes. */
export interface OffSteps {
  send: () => Promise<Delivery>;
  wait: (ms: number) => Promise<void>;
  read: () => Promise<readonly Reading[]>;
  /** False as soon as a new run of the switch has started. An outdated attempt must do nothing more. */
  isCurrent: () => boolean;
  /**
   * True if the Tuya Cloud reports the device as offline and the last state it reported was "off". A device that cannot be reached
   * cannot be switched off, and it is not running as far as anyone knows. Then a failed command ends the order instead of repeating it forever.
   * Left out, the device is never assumed to be off.
   */
  assumedOff?: () => boolean;
}

/**
 * After a command that was delivered. 'local' counts as confirmed. After 'cloud' the plugin waits, asks the Tuya Cloud and
 * counts only an answer "off" as confirmed. That Tuya accepted the command is not enough, and neither is an unknown state.
 * The run is checked at the start and after every wait.
 */
export async function verifyDelivered(steps: OffSteps, code: string, delivery: Delivery): Promise<OffOutcome> {
  if (!steps.isCurrent()) {
    return 'stale';
  }
  if (delivery === 'local') {
    return 'confirmed';
  }
  await steps.wait(VALVE_VERIFY_MS);
  if (!steps.isCurrent()) {
    return 'stale';
  }
  let reading: boolean | undefined;
  try {
    reading = switchReading(await steps.read(), code);
  } catch {
    reading = undefined;
  }
  if (!steps.isCurrent()) {
    return 'stale';
  }
  return reading === false ? 'confirmed' : 'unconfirmed';
}

/** One complete attempt: send, then verify. A command that fails is an attempt that is not confirmed, unless the run is outdated. */
export async function attemptOff(steps: OffSteps, code: string): Promise<OffOutcome> {
  let delivery: Delivery;
  try {
    delivery = await steps.send();
  } catch {
    if (!steps.isCurrent()) {
      return 'stale';
    }
    return steps.assumedOff?.() === true ? 'confirmed' : 'unconfirmed';
  }
  return verifyDelivered(steps, code, delivery);
}

export interface OffCheckInput {
  /** Last known state of the switch. */
  reading: boolean | undefined;
  hasEnd: boolean;
  offPending: boolean;
  startedAt: number;
  lastCheck: number;
  now: number;
}

/** A state "off" never ends a running timer by itself. It only tells whether the Tuya Cloud should be asked. */
export function needsOffCheck(input: OffCheckInput): boolean {
  return (
    input.reading === false &&
    input.hasEnd &&
    !input.offPending &&
    input.now - input.startedAt > VALVE_GRACE_MS &&
    input.now - input.lastCheck >= VALVE_RETRY_MS
  );
}

export interface ClearCheck {
  /** What the Tuya Cloud answered. */
  reading: boolean | undefined;
  runCurrent: boolean;
  onUnderway: boolean;
  offPending: boolean;
  sameEnd: boolean;
}

/** Checked again right before a running timer is cleared after the answer of the Tuya Cloud came back. Every condition has to hold. */
export function mayClearAfterCheck(input: ClearCheck): boolean {
  return input.reading === false && input.runCurrent && !input.onUnderway && !input.offPending && input.sameEnd;
}
