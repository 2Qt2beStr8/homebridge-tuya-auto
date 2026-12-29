import { PeakLearner } from './appliance.js';

/** An outlet that is off or cannot be reached is told after this time, or earlier if a shorter time is set. */
export const ALWAYS_ON_OFF_MS = 600_000;

const SHARE_OF_PEAK = 0.1;
const MIN_LIMIT_WATTS = 1;
const MAX_LIMIT_WATTS = 10;

/** Why an appliance counts as stopped. */
export type StopReason = 'off' | 'unreachable' | 'idle';

/** What has to survive a restart of Homebridge, so that an open alarm is neither lost nor told twice. */
export interface AlwaysOnMemory {
  /** Highest power in watts that was held for a while. */
  peak: number;
  /** The alarm because the outlet is off or cannot be reached. */
  outlet: boolean;
  /** The alarm because the appliance uses no power. */
  idle: boolean;
}

export interface AlwaysOnOptions {
  /** So long an appliance may pause. A freezer does that all the time. */
  pauseMs: number;
  /** Limit in watts from the settings. Without it, the limit is learned. */
  watts: number | undefined;
  /** False for an outlet that does not measure its power. Then only "off" and "cannot be reached" are noticed. */
  measures: boolean;
}

export interface OutletState {
  reachable: boolean;
  /** Undefined while it is not known. */
  on: boolean | undefined;
  power: number | undefined;
}

export interface AlwaysOnEvents {
  /** `reason` is undefined when the appliance runs again. */
  onChange: (reason: StopReason | undefined) => void;
  /** The outlet has only reported 0 W so far, so a stopped appliance cannot be told from a small one. */
  onSilent: () => void;
}

export function readAlwaysOn(value: unknown): AlwaysOnMemory {
  const stored = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const peak = stored['peak'];
  return { peak: typeof peak === 'number' && Number.isFinite(peak) && peak > 0 ? peak : 0, outlet: stored['outlet'] === true, idle: stored['idle'] === true };
}

/** Notices when an appliance that should always run has stopped, for example a freezer. */
export class AlwaysOnWatch {
  private readonly learner: PeakLearner;
  private outletTimer: NodeJS.Timeout | undefined;
  private idleTimer: NodeJS.Timeout | undefined;
  private silentTimer: NodeJS.Timeout | undefined;
  private silentTold = false;
  private outletReason: StopReason = 'off';

  constructor(
    private readonly options: AlwaysOnOptions,
    readonly memory: AlwaysOnMemory,
    private readonly events: AlwaysOnEvents,
  ) {
    this.learner = new PeakLearner(() => this.memory.peak, watts => {
      this.memory.peak = watts;
    });
  }

  get stopped(): boolean {
    return this.memory.outlet || this.memory.idle;
  }

  /** A tenth of the highest power, so that an appliance which often only needs little is not taken for a stopped one. */
  get limit(): number {
    return this.options.watts ?? Math.min(MAX_LIMIT_WATTS, Math.max(MIN_LIMIT_WATTS, this.memory.peak * SHARE_OF_PEAK));
  }

  get outletMs(): number {
    return Math.min(this.options.pauseMs, ALWAYS_ON_OFF_MS);
  }

  update(state: OutletState): void {
    const before = this.stopped;
    const outletFails = !state.reachable || state.on === false;
    if (outletFails) {
      this.outletReason = state.reachable ? 'off' : 'unreachable';
      this.learner.stop();
    }
    this.checkOutlet(outletFails);
    if (this.options.measures) {
      this.checkPower(outletFails, state.power);
    }
    if (before && !this.stopped) {
      this.events.onChange(undefined);
    }
  }

  stop(): void {
    this.learner.stop();
    this.stopOutletTimer();
    this.stopIdleTimer();
    this.stopSilentTimer();
  }

  private checkOutlet(fails: boolean): void {
    if (!fails) {
      this.stopOutletTimer();
      this.memory.outlet = false;
      return;
    }
    if (this.memory.outlet || this.outletTimer) {
      return;
    }
    this.outletTimer = setTimeout(() => {
      this.outletTimer = undefined;
      this.raise('outlet', this.outletReason);
    }, this.outletMs);
    this.outletTimer.unref();
  }

  private checkPower(outletFails: boolean, power: number | undefined): void {
    if (!outletFails) {
      if (power === undefined) {
        // Not known: neither a sign of life nor of the opposite.
        return;
      }
      this.learner.update(power);
      this.checkSilent(power);
      if (this.memory.peak === 0 || power >= this.limit) {
        this.stopIdleTimer();
        this.memory.idle = false;
        return;
      }
    }
    if (this.memory.idle || this.idleTimer) {
      return;
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      this.raise('idle', 'idle');
    }, this.options.pauseMs);
    this.idleTimer.unref();
  }

  private checkSilent(power: number): void {
    if (power > 0 || this.memory.peak > 0 || this.silentTold) {
      this.stopSilentTimer();
      return;
    }
    this.silentTimer ??= setTimeout(() => {
      this.silentTimer = undefined;
      this.silentTold = true;
      this.events.onSilent();
    }, this.options.pauseMs).unref();
  }

  private raise(kind: 'outlet' | 'idle', reason: StopReason): void {
    const before = this.stopped;
    this.memory[kind] = true;
    if (!before) {
      this.events.onChange(reason);
    }
  }

  private stopOutletTimer(): void {
    clearTimeout(this.outletTimer);
    this.outletTimer = undefined;
  }

  private stopIdleTimer(): void {
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
  }

  private stopSilentTimer(): void {
    clearTimeout(this.silentTimer);
    this.silentTimer = undefined;
  }
}
