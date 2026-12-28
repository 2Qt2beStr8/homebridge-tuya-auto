/** So long the outlet stays off before the plugin switches it on again, and the time between two attempts. */
export const SWITCH_ON_WAIT_MS = 60_000;
/** After so many attempts the plugin tries it less often. The Tuya Cloud limits the number of requests. */
export const SWITCH_ON_ATTEMPTS = 5;
export const SWITCH_ON_SLOW_MS = 900_000;
/** Whoever switches the outlet off again within this time wants it to stay off. So does an outlet that protects itself against too much power. */
export const STAY_OFF_MS = 600_000;

/** What has to survive a restart of Homebridge. */
export interface SwitchOnMemory {
  /** Switches that were on before. With several switches only these are switched on again. */
  codes: string[];
  /** When the plugin switched the outlet on. */
  onAt?: number | undefined;
  /** The outlet was switched off a second time, so it stays off until somebody switches it on. */
  stayOff: boolean;
}

export type SwitchOnEvent = 'waiting' | 'done' | 'stays-off' | 'failed' | 'slow';

export interface SwitchOnSteps {
  /** All switches of the outlet. */
  codes: readonly string[];
  send: (code: string) => Promise<unknown>;
  onEvent: (event: SwitchOnEvent, reason: string) => void;
}

export function readSwitchOn(value: unknown): SwitchOnMemory {
  const { codes, onAt, stayOff } = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return {
    codes: Array.isArray(codes) ? codes.filter(code => typeof code === 'string') : [],
    onAt: typeof onAt === 'number' && Number.isFinite(onAt) ? onAt : undefined,
    stayOff: stayOff === true,
  };
}

/** Switches an outlet on again that should always run, but was switched off, for example by "Turn everything off". */
export class SwitchOnAgain {
  private state: 'on' | 'off' | 'away' | undefined;
  private timer: NodeJS.Timeout | undefined;
  private attempt = 0;
  /** The plugin has sent the command and the outlet has not reported "on" yet. */
  private ordered = false;

  constructor(
    private readonly steps: SwitchOnSteps,
    readonly memory: SwitchOnMemory,
  ) {}

  /** `onCodes`: the switches that are on now. */
  update(state: 'on' | 'off' | 'away', onCodes: readonly string[]): void {
    const before = this.state;
    this.state = state;
    if (state === 'on') {
      this.memory.codes = [...onCodes];
    }
    if (state === before) {
      return;
    }
    if (state === 'away') {
      this.stop();
    } else if (state === 'on') {
      this.switchedOn();
    } else {
      this.switchedOff(before === 'on');
    }
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.ordered = false;
    this.attempt = 0;
  }

  private switchedOn(): void {
    const byPlugin = this.ordered;
    this.stop();
    if (byPlugin) {
      this.memory.onAt = Date.now();
      this.steps.onEvent('done', '');
      return;
    }
    if (this.memory.stayOff) {
      // Somebody else has switched it on, so it is meant to run again.
      this.memory.stayOff = false;
      this.memory.onAt = undefined;
    }
  }

  /** `directly`: it was on right before. After a power cut an outlet can also come back switched off, which nobody wanted. */
  private switchedOff(directly: boolean): void {
    if (this.memory.stayOff) {
      return;
    }
    const since = this.memory.onAt === undefined ? undefined : Date.now() - this.memory.onAt;
    if (directly && since !== undefined && since >= 0 && since < STAY_OFF_MS) {
      this.memory.stayOff = true;
      this.steps.onEvent('stays-off', '');
      return;
    }
    if (this.wanted().length === 0) {
      return;
    }
    this.steps.onEvent('waiting', '');
    this.plan();
  }

  /** With several switches and without knowing which ones were on, the plugin does nothing. */
  private wanted(): readonly string[] {
    const known = this.memory.codes.filter(code => this.steps.codes.includes(code));
    return known.length > 0 || this.steps.codes.length > 1 ? known : this.steps.codes;
  }

  private plan(): void {
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.attempt += 1;
      this.ordered = true;
      const attempt = this.attempt;
      let sent = 0;
      this.sendAll(() => { sent += 1; }).catch((error: unknown) => {
        // Nothing got through: if the outlet reports "on" now, somebody else has switched it on.
        if (sent === 0 && attempt === this.attempt) {
          this.ordered = false;
        }
        if (attempt === 1) {
          this.steps.onEvent('failed', error instanceof Error ? error.message : String(error));
        }
      });
      if (attempt === SWITCH_ON_ATTEMPTS + 1) {
        this.steps.onEvent('slow', '');
      }
      // The next attempt only happens if the outlet does not report "on" until then.
      this.plan();
    }, this.attempt > SWITCH_ON_ATTEMPTS ? SWITCH_ON_SLOW_MS : SWITCH_ON_WAIT_MS);
    this.timer.unref();
  }

  private async sendAll(onSent: () => void): Promise<void> {
    for (const code of this.wanted()) {
      await this.steps.send(code);
      onSent();
    }
  }
}
