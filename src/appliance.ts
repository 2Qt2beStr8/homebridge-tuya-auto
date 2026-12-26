/** Power has to stay above the limit for this long before an appliance counts as running. Also the time after which a level counts as learned. */
export const APPLIANCE_START_MS = 10_000;
/** An outlet that is on and reports 0 W for this long, although it never reported more, cannot be watched. */
export const APPLIANCE_SILENT_MS = 300_000;
export const APPLIANCE_DEFAULT_MINUTES = 5;
const APPLIANCE_MAX_MINUTES = 120;

const SHARE_OF_PEAK = 0.2;
const MIN_LIMIT_WATTS = 1;
const MAX_LIMIT_WATTS = 10;

/** What has to survive a restart of Homebridge. */
export interface ApplianceMemory {
  running: boolean;
  /** Highest power in watts that was held for a while. */
  peak: number;
}

export type ApplianceEvent = 'started' | 'finished' | 'learned' | 'silent';

export interface ApplianceOptions {
  /** Limit in watts from the settings. Without it, the limit is learned. */
  watts: number | undefined;
  /** Time below the limit after which the appliance has finished. */
  finishMs: number;
}

/**
 * The limit between standby and running: a fifth of the highest power seen so far, at least 1 W and at most 10 W.
 * So a lamp with 3 W works as well as a washing machine with 2000 W, whose motor often needs only a small part of that.
 */
export function learnedLimit(peak: number): number {
  return Math.min(MAX_LIMIT_WATTS, Math.max(MIN_LIMIT_WATTS, peak * SHARE_OF_PEAK));
}

/** Minutes from the settings, or the default if they make no sense. */
export function finishMinutes(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.min(value, APPLIANCE_MAX_MINUTES) : APPLIANCE_DEFAULT_MINUTES;
}

export function readMemory(value: unknown): ApplianceMemory {
  const stored = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const peak = stored['peak'];
  return { running: stored['running'] === true, peak: typeof peak === 'number' && Number.isFinite(peak) && peak > 0 ? peak : 0 };
}

/** Finds the highest power that was held for a while. A short peak when a motor starts does not count. */
export class PeakLearner {
  private timer: NodeJS.Timeout | undefined;
  private power = 0;
  /** Lowest power since the timer was started. */
  private held = 0;

  constructor(
    private readonly peak: () => number,
    private readonly onHeld: (watts: number) => void,
  ) {}

  update(power: number): void {
    this.power = power;
    if (this.timer) {
      this.held = Math.min(this.held, power);
      return;
    }
    if (power <= this.peak()) {
      return;
    }
    this.held = power;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.held > this.peak()) {
        this.onHeld(this.held);
      }
      this.update(this.power);
    }, APPLIANCE_START_MS);
    this.timer.unref();
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}

/** Finds out from the power of an outlet whether the appliance behind it is running. Values may come at any time, a steady value only once. */
export class ApplianceWatch {
  private power: number | undefined;
  private changeTimer: NodeJS.Timeout | undefined;
  private silentTimer: NodeJS.Timeout | undefined;
  private readonly learner: PeakLearner;
  private silentTold = false;

  constructor(
    private readonly options: ApplianceOptions,
    readonly memory: ApplianceMemory,
    private readonly onEvent: (event: ApplianceEvent) => void,
  ) {
    this.learner = new PeakLearner(() => this.memory.peak, watts => {
      const before = learnedLimit(this.memory.peak);
      this.memory.peak = watts;
      if (this.options.watts === undefined && learnedLimit(watts) !== before) {
        this.onEvent('learned');
      }
      this.decide();
    });
  }

  get running(): boolean {
    return this.memory.running;
  }

  get limit(): number {
    return this.options.watts ?? learnedLimit(this.memory.peak);
  }

  /** The power now. Undefined while it is not known, for example because the outlet is offline: then nothing changes. */
  update(power: number | undefined, switchedOff = false): void {
    this.power = switchedOff && power !== undefined ? 0 : power;
    if (this.power === undefined) {
      this.stop();
      return;
    }
    if (switchedOff && this.memory.running) {
      this.stop();
      this.change(false);
      return;
    }
    this.learner.update(this.power);
    this.listen(this.power, switchedOff);
    this.decide();
  }

  stop(): void {
    this.learner.stop();
    for (const timer of [this.changeTimer, this.silentTimer]) {
      if (timer) {
        clearTimeout(timer);
      }
    }
    this.changeTimer = undefined;
    this.silentTimer = undefined;
  }

  private listen(power: number, switchedOff: boolean): void {
    const silent = power === 0 && !switchedOff && this.memory.peak === 0 && !this.silentTold;
    if (!silent) {
      if (this.silentTimer) {
        clearTimeout(this.silentTimer);
        this.silentTimer = undefined;
      }
      return;
    }
    if (this.silentTimer) {
      return;
    }
    this.silentTimer = setTimeout(() => {
      this.silentTimer = undefined;
      this.silentTold = true;
      this.onEvent('silent');
    }, APPLIANCE_SILENT_MS);
    this.silentTimer.unref();
  }

  private decide(): void {
    const wanted = this.power !== undefined && this.power >= this.limit;
    if (wanted === this.memory.running) {
      if (this.changeTimer) {
        clearTimeout(this.changeTimer);
        this.changeTimer = undefined;
      }
      return;
    }
    if (this.changeTimer) {
      return;
    }
    this.changeTimer = setTimeout(() => {
      this.changeTimer = undefined;
      this.change(wanted);
    }, wanted ? APPLIANCE_START_MS : this.options.finishMs);
    this.changeTimer.unref();
  }

  private change(running: boolean): void {
    this.memory.running = running;
    this.onEvent(running ? 'started' : 'finished');
  }
}
