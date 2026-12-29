import { METER_MAX_STEP_MS, METER_TICK_MS, addStep } from './run-meter.js';
import type { PowerSince, Sums } from './run-meter.js';

/** Adds up the energy of an outlet all the time. What it counts is handed on in small parts, so nobody has to know when a day ends. */
export class EnergyCounter {
  private since: PowerSince | undefined;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly add: (part: Sums, at: number) => void) {}

  /** The power from now on. Undefined while it is not known. */
  update(power: number | undefined, local: boolean): void {
    this.count();
    this.since = { at: Date.now(), power, local };
    this.tick();
  }

  stop(): void {
    this.count();
    this.since = undefined;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** A steady power is reported only once, so the counter works on by itself. */
  private tick(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.count();
      this.tick();
    }, METER_TICK_MS);
    this.timer.unref();
  }

  private count(): void {
    if (!this.since) {
      return;
    }
    const now = Date.now();
    const part: Sums = { wattHours: 0, ms: 0, gapMs: 0, cloudMs: 0 };
    // If the clock was set, nobody knows how much time has passed.
    if (now - this.since.at <= METER_MAX_STEP_MS) {
      addStep(part, this.since, now);
    }
    this.since.at = now;
    if (part.ms + part.gapMs > 0) {
      this.add(part, now);
    }
  }
}
