import { offRetryDelay, verifyDelivered } from './valve-shutdown.js';
import type { Delivery, Reading } from './valve-shutdown.js';

/** After this many attempts the plugin only tries once an hour. The Tuya Cloud limits the number of requests. */
const SLOW_AFTER = 30;
const SLOWEST_MS = 3_600_000;

export interface SwitchOffSteps {
  /** Codes of the switches that are on now. */
  codes: () => string[];
  send: (code: string) => Promise<Delivery>;
  wait: (ms: number) => Promise<void>;
  /** Reads the state from the Tuya Cloud. */
  read: () => Promise<readonly Reading[]>;
  /** Called at the end: off for sure, or not confirmed and tried again later. The text says why. */
  onOutcome: (off: boolean, attempt: number, reason: string) => void;
}

/** An order to switch an outlet off. It is repeated until the outlet is off, and it waits while the outlet is offline. */
export class SwitchOffOrder {
  private run = 0;
  private active = false;
  private online = true;
  private busy = false;
  private attempt = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly steps: SwitchOffSteps) {}

  get open(): boolean {
    return this.active;
  }

  start(): void {
    if (this.active) {
      return;
    }
    this.active = true;
    this.run += 1;
    this.attempt = 0;
    this.next();
  }

  cancel(): void {
    this.active = false;
    this.run += 1;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  /** The state of the outlet. Undefined while it is offline. */
  update(on: boolean | undefined): void {
    const back = !this.online && on !== undefined;
    this.online = on !== undefined;
    if (!this.active) {
      return;
    }
    if (on === false) {
      const attempt = this.attempt;
      this.cancel();
      this.steps.onOutcome(true, attempt, '');
    } else if (back && !this.busy) {
      this.next();
    }
  }

  private next(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (!this.online || this.busy) {
      return;
    }
    const run = this.run;
    this.attempt += 1;
    this.busy = true;
    this.tryOnce(run)
      .catch((error: unknown) => (error instanceof Error ? error.message : String(error)))
      .then(reason => {
        this.busy = false;
        if (this.run !== run) {
          // A new order may have started while the old attempt was still waiting.
          if (this.active) this.next();
          return;
        }
        const attempt = this.attempt;
        if (reason === undefined) {
          this.cancel();
          this.steps.onOutcome(true, attempt, '');
          return;
        }
        this.timer = setTimeout(() => {
          this.timer = undefined;
          this.next();
        }, attempt >= SLOW_AFTER ? SLOWEST_MS : offRetryDelay(attempt));
        this.timer.unref();
        this.steps.onOutcome(false, attempt, reason);
      })
      .catch(() => undefined);
  }

  /** Undefined if all switches are off for sure, otherwise the reason why that is not known. */
  private async tryOnce(run: number): Promise<string | undefined> {
    const isCurrent = (): boolean => this.active && this.run === run;
    for (const code of this.steps.codes()) {
      const delivery = await this.steps.send(code);
      const outcome = await verifyDelivered({ send: () => this.steps.send(code), wait: this.steps.wait, read: this.steps.read, isCurrent }, code, delivery);
      if (outcome === 'unconfirmed') {
        return 'the device did not confirm that it is off';
      }
      if (outcome === 'stale') {
        return 'no longer needed';
      }
    }
    return undefined;
  }
}
