/** The meter counts at least this often while an appliance runs. A steady power is reported only once. */
export const METER_TICK_MS = 60_000;
/** A longer time without a count is a gap: Homebridge was not running, or the clock was set. A short restart is bridged with the last power. */
export const METER_MAX_STEP_MS = 180_000;
/** More than this share of a run without local readings makes its energy an estimate. */
const ESTIMATE_SHARE = 0.1;
const MS_PER_HOUR = 3_600_000;

export interface Sums {
  wattHours: number;
  /** Time with a known power. */
  ms: number;
  /** Time in which the power was not known. */
  gapMs: number;
  /** Part of `ms` in which the power came from the cloud and may have been old. */
  cloudMs: number;
}

/** The power since the last count. */
export interface PowerSince {
  /** When it was counted last. */
  at: number;
  /** Undefined while it is not known. */
  power?: number | undefined;
  /** True if it came from the device itself, not from the cloud. */
  local: boolean;
}

/** Adds the time since the last count. */
export function addStep(sums: Sums, since: PowerSince, now: number): void {
  // The clock may have been set back.
  const step = Math.max(0, now - since.at);
  if (since.power === undefined || step > METER_MAX_STEP_MS) {
    sums.gapMs += step;
    return;
  }
  sums.ms += step;
  sums.wattHours += (since.power * step) / MS_PER_HOUR;
  if (!since.local) {
    sums.cloudMs += step;
  }
}

/** A run that is being measured. It survives a restart of Homebridge. */
interface OpenRun extends Sums, PowerSince {
  start: number;
  /** The sums when the power fell below the limit. The time until the appliance counts as finished is not part of the run. */
  end?: Sums | undefined;
}

export interface MeterMemory {
  run?: OpenRun | undefined;
}

export interface Run {
  /** Time of the start in milliseconds since 1970. */
  start: number;
  ms: number;
  wattHours: number;
  /** False if the power was not known for a part of the run, so it used at least this much. */
  complete: boolean;
  /** True if a part of the readings came from the cloud, which is less exact. */
  estimate: boolean;
}

function amount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function readSums(value: unknown): Sums | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const { wattHours, ms, gapMs, cloudMs } = value as Record<string, unknown>;
  return amount(wattHours) && amount(ms) && amount(gapMs) && amount(cloudMs) ? { wattHours, ms, gapMs, cloudMs } : undefined;
}

/** Reads what was stored before a restart. A damaged entry is dropped. */
export function readMeter(value: unknown): MeterMemory {
  const run = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)['run'] : undefined;
  const sums = readSums(run);
  if (!sums) {
    return {};
  }
  const { start, at, power, local, end } = run as Record<string, unknown>;
  if (!amount(start) || !amount(at)) {
    return {};
  }
  return { run: { ...sums, start, at, power: amount(power) ? power : undefined, local: local === true, end: readSums(end) } };
}

/** Adds up the energy of one run of an appliance from the power of its outlet. */
export class RunMeter {
  private timer: NodeJS.Timeout | undefined;

  constructor(readonly memory: MeterMemory) {}

  /**
   * The power from now on. Undefined while it is not known.
   * `above`: it is above the limit. `running`: the appliance already counts as running.
   */
  update(power: number | undefined, above: boolean, running: boolean, local: boolean): void {
    this.count();
    let run = this.memory.run;
    if (!run) {
      if (!above || power === undefined) {
        return;
      }
      const now = Date.now();
      run = { start: now, at: now, wattHours: 0, ms: 0, gapMs: 0, cloudMs: 0, local };
      this.memory.run = run;
    } else if (!above && !running) {
      // It was only a short peak.
      this.drop();
      return;
    }
    run.power = power;
    run.local = local;
    if (above) {
      run.end = undefined;
    } else if (power !== undefined) {
      run.end ??= { wattHours: run.wattHours, ms: run.ms, gapMs: run.gapMs, cloudMs: run.cloudMs };
    }
    this.tick();
  }

  /** Ends the run. Undefined if its start was not seen. */
  finish(): Run | undefined {
    this.count();
    const run = this.memory.run;
    this.drop();
    if (!run) {
      return undefined;
    }
    const { wattHours, ms, gapMs, cloudMs } = run.end ?? run;
    return { start: run.start, ms: ms + gapMs, wattHours, complete: gapMs === 0, estimate: cloudMs > ms * ESTIMATE_SHARE };
  }

  /** Stops counting. The open run stays in the memory. */
  stop(): void {
    this.count();
    this.clear();
  }

  private drop(): void {
    this.clear();
    this.memory.run = undefined;
  }

  private clear(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  private tick(): void {
    this.clear();
    this.timer = setTimeout(() => {
      this.count();
      this.tick();
    }, METER_TICK_MS);
    this.timer.unref();
  }

  private count(): void {
    const run = this.memory.run;
    if (!run) {
      return;
    }
    const now = Date.now();
    addStep(run, run, now);
    run.at = now;
  }
}
