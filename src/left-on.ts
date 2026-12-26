const MAX_MINUTES = 1440;

/** What has to survive a restart of Homebridge. */
export interface LeftOnMemory {
  /** Time at which the outlet was switched on. Undefined while it is off. */
  onSince: number | undefined;
}

/** Minutes from the settings, at most one day. Undefined if the setting is empty or makes no sense. */
export function minutesSetting(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.min(value, MAX_MINUTES) : undefined;
}

/** Tells when an outlet has been on for too long. It counts from the moment the outlet was switched on, whatever the appliance does. */
export class LeftOnWatch {
  private timer: NodeJS.Timeout | undefined;
  private told = false;

  constructor(
    private readonly limitMs: number,
    readonly memory: LeftOnMemory,
    private readonly onSave: () => void,
    private readonly onTooLong: () => void,
  ) {}

  /** True from the moment the limit is reached until the outlet is off. */
  get tooLong(): boolean {
    return this.told;
  }

  /** True if the outlet is on for longer than the limit, also before this was told. */
  get overdue(): boolean {
    return this.told || (this.memory.onSince !== undefined && Date.now() - this.memory.onSince >= this.limitMs);
  }

  /** The state of the outlet. Undefined while it is not known, for example offline: the time goes on, but nothing is reported. */
  update(on: boolean | undefined): void {
    if (on === undefined) {
      this.stop();
      return;
    }
    if (!on) {
      this.stop();
      this.told = false;
      if (this.memory.onSince !== undefined) {
        this.memory.onSince = undefined;
        this.onSave();
      }
      return;
    }
    if (this.memory.onSince === undefined || this.memory.onSince > Date.now()) {
      this.memory.onSince = Date.now();
      this.onSave();
    }
    if (this.told || this.timer) {
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.told = true;
      this.onTooLong();
    }, Math.max(0, this.memory.onSince + this.limitMs - Date.now()));
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }
}
