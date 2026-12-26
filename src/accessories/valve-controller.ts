import type { Service } from 'homebridge';
import { coalesce } from '../coalesce.js';
import { isRepeatedCommand } from '../repeat.js';
import type { LastCommand } from '../repeat.js';
import { fetchDeviceStatus, sendCommands } from '../tuya/devices.js';
import {
  VALVE_DEFAULT_SECONDS,
  VALVE_MAX_SECONDS,
  VALVE_OFF_ATTEMPTS,
  clampDuration,
  countdownFor,
  countdownValue,
  remainingSeconds,
} from '../valve.js';
import { RunCounter, attemptOff, clearShutdown, mayClearAfterCheck, needsOffCheck, offRetryDelay, readShutdown, replaceShutdown, restartProtectionMessage, resumeAction, saveOffPending, switchReading, tryPersist, verifyDelivered } from '../valve-shutdown.js';
import type { Delivery, OffOutcome, OffSteps, PersistResult } from '../valve-shutdown.js';
import type { AccessoryContext, Of } from './accessory-context.js';

function pause(ms: number): Promise<void> {
  return new Promise<void>(resolve => {
    setTimeout(resolve, ms).unref();
  });
}

/**
 * The irrigation valve of an accessory: the timer of the Home app, the order to switch off when the time is over,
 * the repeated attempts until the device confirms, and the resume after a restart of Homebridge.
 */
export class ValveController {
  private readonly valveTimers = new Map<string, NodeJS.Timeout>();
  private readonly valveEnds = new Map<string, number>();
  private readonly valveStarted = new Map<string, number>();
  private readonly valveCalls = new Map<string, Promise<void>>();
  private readonly valveLast = new Map<string, LastCommand>();
  private readonly valveRuns = new RunCounter();
  private readonly valveSaved = new Map<string, boolean>();
  /** When the Tuya Cloud was last asked because a state said "off" while the timer ran. */
  private readonly valveChecked = new Map<string, number>();
  /** Switches for which a command to turn on is under way. An attempt to turn off sends nothing meanwhile. */
  private readonly onUnderway = new Set<string>();

  constructor(private readonly ctx: AccessoryContext) {}

  /** Ends all timers and attempts, for a device that is no longer in the Tuya account. */
  dispose(): void {
    for (const code of [...this.valveTimers.keys(), ...this.valveEnds.keys()]) {
      this.valveRuns.next(code);
      this.stopValveTimers(code);
    }
  }

  private valveState(code: string, on: number, off: number): number | undefined {
    const value = this.ctx.flag(code);
    if (value === undefined) {
      return undefined;
    }
    return value ? on : off;
  }

  /** True while a switch-off order for this switch is not yet confirmed. */
  hasOffOrder(code: string): boolean {
    return readShutdown(this.ctx.accessory.context, code).offPending;
  }

  /** Irrigation valve with the timer of the Home app. The plugin switches the device off when the time is over. */
  setup(toggle: Of<'switch'>, name: string): void {
    const C = this.ctx.Characteristic;
    const code = toggle.code;
    const staleSwitch = this.ctx.accessory.getServiceById(this.ctx.Service.Switch, code);
    if (staleSwitch) {
      this.ctx.accessory.removeService(staleSwitch);
    }
    const service = this.ctx.accessory.getServiceById(this.ctx.Service.Valve, code) ?? this.ctx.accessory.addService(this.ctx.Service.Valve, name, code);
    service.setCharacteristic(C.ValveType, C.ValveType.IRRIGATION);
    service.setCharacteristic(C.IsConfigured, C.IsConfigured.CONFIGURED);

    const setDuration = service.getCharacteristic(C.SetDuration);
    setDuration.setProps({ minValue: 0, maxValue: VALVE_MAX_SECONDS, minStep: 1 });
    setDuration.onGet(() => this.valveDuration(code));
    setDuration.onSet(value => {
      this.changeDuration(code, service, Number(value));
    });
    setDuration.updateValue(this.valveDuration(code));

    const remaining = service.getCharacteristic(C.RemainingDuration);
    remaining.setProps({ minValue: 0, maxValue: VALVE_MAX_SECONDS });
    remaining.onGet(() => remainingSeconds(this.valveEnds.get(code), Date.now()));

    this.ctx.bind(
      service.getCharacteristic(C.Active),
      () => this.valveState(code, C.Active.ACTIVE, C.Active.INACTIVE),
      async value => {
        await this.setValve(code, service, Number(value) === C.Active.ACTIVE);
      },
    );
    this.ctx.bind(service.getCharacteristic(C.InUse), () => this.valveState(code, C.InUse.IN_USE, C.InUse.NOT_IN_USE));
    this.ctx.updaters.push(() => {
      this.syncValve(code, service);
    });
    this.resumeValve(code, service);
  }

  private valveDuration(code: string): number {
    const stored = this.ctx.accessory.context[`valveDuration:${code}`];
    return typeof stored === 'number' ? clampDuration(stored) : VALVE_DEFAULT_SECONDS;
  }

  /** An open order to switch the valve off is not touched by a new duration. The pump is still running and has to be switched off first. */
  private changeDuration(code: string, service: Service, requested: number): void {
    const seconds = clampDuration(requested);
    this.ctx.accessory.context[`valveDuration:${code}`] = seconds;
    this.ctx.api.updatePlatformAccessories([this.ctx.accessory]);
    if (seconds !== requested) {
      service.updateCharacteristic(this.ctx.Characteristic.SetDuration, seconds);
    }
    if (this.valveEnds.has(code) && this.ctx.flag(code) === true && !readShutdown(this.ctx.accessory.context, code).offPending) {
      this.startValveTimer(code, service, seconds);
      this.sendCountdown(code, seconds).catch(() => undefined);
    }
  }

  /** The countdown of the device lets it switch off by itself, even if Homebridge stops. Devices without one rely on the timer of the plugin. */
  private async sendCountdown(code: string, seconds: number): Promise<void> {
    const countdown = countdownFor(this.ctx.schema, code);
    const value = countdown ? countdownValue(countdown, seconds) : undefined;
    if (!countdown || value === undefined) {
      return;
    }
    try {
      await sendCommands(this.ctx.cloud, this.ctx.deviceId, [{ code: countdown.code, value }]);
      this.ctx.log.debug('%s: countdown %s of the device set to %d', this.ctx.name, countdown.code, value);
    } catch (error) {
      this.ctx.log.debug('%s: countdown %s could not be set: %s', this.ctx.name, countdown.code, error instanceof Error ? error.message : String(error));
    }
  }

  /**
   * The Home app can send the same switch command several times. Commands that overlap in time run once.
   * A command to turn off that comes while the device is still being turned on waits for that, so it is never lost.
   */
  private async setValve(code: string, service: Service, on: boolean): Promise<void> {
    const turningOn = on ? undefined : this.valveCalls.get(`${code}:on`);
    if (turningOn) {
      await turningOn.catch(() => undefined);
    }
    return coalesce(this.valveCalls, `${code}:${on ? 'on' : 'off'}`, () => this.applyValve(code, service, on));
  }

  /** A command that repeats the one before within a few seconds is ignored, also when the first one has already finished. */
  private async applyValve(code: string, service: Service, on: boolean): Promise<void> {
    if (isRepeatedCommand(this.valveLast.get(code), on, Date.now())) {
      this.ctx.log.debug('%s: repeated command ignored', this.ctx.label(code));
      return;
    }
    this.valveLast.set(code, { on, at: Date.now() });
    try {
      await this.runValve(code, service, on);
    } catch (error) {
      this.valveLast.delete(code);
      throw error;
    }
    this.valveLast.set(code, { on, at: Date.now() });
  }

  /**
   * A command to turn on starts its run before it sends anything. From then on, every older attempt to turn off is out of date.
   * It can no longer confirm anything, clear the timer or change the state that the new run sets.
   */
  private async runValve(code: string, service: Service, on: boolean): Promise<void> {
    const C = this.ctx.Characteristic;
    if (!on) {
      await this.switchOff(code, service);
      return;
    }
    this.valveRuns.next(code);
    this.onUnderway.add(code);
    try {
      await this.ctx.command(code, true);
    } catch (error) {
      this.resumeOffAfterFailedOn(code, service);
      throw error;
    } finally {
      this.onUnderway.delete(code);
    }
    const seconds = this.valveDuration(code);
    this.valveStarted.set(code, Date.now());
    this.startValveTimer(code, service, seconds);
    this.ctx.log.info('%s: valve opened for %d seconds (HomeKit)', this.ctx.label(code), seconds);
    await this.sendCountdown(code, seconds);
    service.updateCharacteristic(C.InUse, C.InUse.IN_USE);
  }

  /** The command to turn on failed. An open order to turn off must not be lost, so its attempts start again with the new run. */
  private resumeOffAfterFailedOn(code: string, service: Service): void {
    if (!readShutdown(this.ctx.accessory.context, code).offPending) {
      return;
    }
    this.stopValveTimers(code);
    this.retryOff(code, service, 1, this.valveRuns.current(code));
  }

  /** Saves the cache of the accessory. Homebridge does not report if the file was written, so only an error that is thrown is found. */
  private store(): void {
    this.ctx.api.updatePlatformAccessories([this.ctx.accessory]);
  }

  /** Tells the result of a save of the shutdown data. The restart protection only counts as saved after a save that worked. */
  private reportProtection(code: string, result: PersistResult): void {
    if (!result.ok) {
      const reason = result.error ?? 'unknown error';
      if (this.valveSaved.get(code) !== false) {
        this.ctx.log.error('%s', restartProtectionMessage(this.ctx.label(code), reason));
      } else {
        this.ctx.log.debug('%s: the restart protection could not be saved again: %s', this.ctx.label(code), reason);
      }
      this.valveSaved.set(code, false);
      return;
    }
    if (this.valveSaved.get(code) === false) {
      this.ctx.log.info('%s: the restart protection of the valve is saved now.', this.ctx.label(code));
    }
    this.valveSaved.set(code, true);
  }

  /** Stops the timer or the repeated attempts in memory. The stored data is not touched. */
  private stopValveTimers(code: string): void {
    const timer = this.valveTimers.get(code);
    if (timer) {
      clearTimeout(timer);
      this.valveTimers.delete(code);
    }
  }

  /**
   * Starts the timer of a new run. Attempts to switch off from an older run end here, in every case.
   * The new end time is saved first. If that fails, the old end time and the old open order stay in the cache.
   */
  private startValveTimer(code: string, service: Service, seconds: number): void {
    this.valveRuns.next(code);
    this.stopValveTimers(code);
    const ends = Date.now() + seconds * 1000;
    this.valveEnds.set(code, ends);
    const result = replaceShutdown(this.ctx.accessory.context, code, ends, () => {
      this.store();
    });
    if (!result.ok) {
      const restored = tryPersist(() => {
        this.store();
      });
      if (!restored.ok) {
        this.ctx.log.warn('%s: the old shutdown data could not be saved again after the failed save: %s', this.ctx.label(code), restored.error ?? 'unknown error');
      }
    }
    this.reportProtection(code, result);
    service.updateCharacteristic(this.ctx.Characteristic.RemainingDuration, seconds);
    const timer = setTimeout(() => {
      this.valveTimers.delete(code);
      this.finishValve(code, service, 1);
    }, seconds * 1000);
    timer.unref();
    this.valveTimers.set(code, timer);
  }

  /** Ends the run: the timer, the stored end time and an open order to switch off. Used when the device is confirmed off. */
  private clearValveTimer(code: string, service?: Service): void {
    this.valveRuns.next(code);
    this.stopValveTimers(code);
    this.valveEnds.delete(code);
    const stored = readShutdown(this.ctx.accessory.context, code);
    if (stored.endsAt !== undefined || stored.offPending) {
      clearShutdown(this.ctx.accessory.context, code);
      const result = tryPersist(() => {
        this.store();
      });
      if (!result.ok) {
        this.ctx.log.warn('%s: the cleared valve timer could not be saved (%s). After a restart of Homebridge the plugin may switch the valve off once.', this.ctx.label(code), result.error ?? 'unknown error');
      }
    }
    service?.updateCharacteristic(this.ctx.Characteristic.RemainingDuration, 0);
  }

  /**
   * Switches the device off when the time is over. The end time stays stored and the order stays open until the device has confirmed it.
   * If that fails, it tries again, so that a pump never keeps running. An attempt of an older run does nothing.
   */
  private finishValve(code: string, service: Service, attempt: number, run = this.valveRuns.current(code)): void {
    if (!this.valveRuns.isCurrent(code, run)) {
      return;
    }
    if (attempt === 1) {
      this.ctx.log.info('%s: the timer ended, turning off.', this.ctx.label(code));
      this.markOffOpen(code);
    } else if (this.valveSaved.get(code) === false) {
      this.reportProtection(
        code,
        tryPersist(() => {
          this.store();
        }),
      );
    }
    this.settleOff(code, service, attempt, run, attemptOff(this.offSteps(code, run), code));
  }

  /** Marks the order to turn off as open and saves it. The end time stays stored. */
  private markOffOpen(code: string): void {
    this.reportProtection(
      code,
      saveOffPending(this.ctx.accessory.context, code, Date.now(), () => {
        this.store();
      }),
    );
  }

  /** The steps of one attempt to turn off. Nothing is sent if the run is outdated or a command to turn on is under way. */
  private offSteps(code: string, run: number): OffSteps {
    return {
      send: () => this.ctx.command(code, false, { force: true, optimistic: false, proceed: () => this.valveRuns.isCurrent(code, run) && !this.onUnderway.has(code) }),
      wait: pause,
      read: () => fetchDeviceStatus(this.ctx.cloud, this.ctx.deviceId),
      isCurrent: () => this.valveRuns.isCurrent(code, run),
      assumedOff: () => !this.ctx.online && this.ctx.flag(code) === false,
    };
  }

  /** Acts on the result of an attempt. The run is checked again right before anything stored changes. */
  private settleOff(code: string, service: Service, attempt: number, run: number, outcome: Promise<OffOutcome>): void {
    outcome
      .then(result => {
        if (result === 'stale' || !this.valveRuns.isCurrent(code, run)) {
          return;
        }
        if (result === 'confirmed') {
          this.confirmOff(code, service, run);
        } else {
          this.retryOff(code, service, attempt, run);
        }
      })
      .catch((error: unknown) => {
        this.ctx.log.debug('%s: the attempt to turn off ended with an error: %s', this.ctx.label(code), error instanceof Error ? error.message : String(error));
      });
  }

  /** The device is confirmed off, by its own local report or by the Tuya Cloud when asked. Only then the order ends. */
  private confirmOff(code: string, service: Service, run: number): void {
    if (!this.valveRuns.isCurrent(code, run)) {
      return;
    }
    const C = this.ctx.Characteristic;
    this.ctx.values.set(code, false);
    this.ctx.log.debug('%s: the device is confirmed off.', this.ctx.label(code));
    this.clearValveTimer(code, service);
    service.updateCharacteristic(C.Active, C.Active.INACTIVE);
    service.updateCharacteristic(C.InUse, C.InUse.NOT_IN_USE);
  }

  /** The device is not confirmed off: the order stays stored and the plugin tries again. */
  private retryOff(code: string, service: Service, attempt: number, run: number): void {
    if (!this.valveRuns.isCurrent(code, run)) {
      return;
    }
    if (attempt === VALVE_OFF_ATTEMPTS) {
      this.ctx.log.error('%s: could not turn off after %d attempts. The plugin keeps trying every 5 minutes until the device is off. Please check the device.', this.ctx.label(code), attempt);
    } else if (attempt > VALVE_OFF_ATTEMPTS && (attempt - VALVE_OFF_ATTEMPTS) % 12 === 0) {
      this.ctx.log.warn('%s: the device is still not confirmed off after %d attempts. The plugin keeps trying every 5 minutes.', this.ctx.label(code), attempt);
    }
    const delay = offRetryDelay(attempt);
    this.ctx.log.debug('%s: the device is not confirmed off. The next attempt is in %d seconds.', this.ctx.label(code), Math.round(delay / 1000));
    const retry = setTimeout(() => {
      this.valveTimers.delete(code);
      this.finishValve(code, service, attempt + 1, run);
    }, delay);
    retry.unref();
    this.valveTimers.set(code, retry);
  }

  /** The Home app stores the value it wrote. As long as the device has not confirmed off, the valve is shown as active. */
  private showActive(code: string, service: Service, run: number): void {
    if (this.valveRuns.isCurrent(code, run) && readShutdown(this.ctx.accessory.context, code).offPending) {
      service.updateCharacteristic(this.ctx.Characteristic.Active, this.ctx.Characteristic.Active.ACTIVE);
    }
  }

  /** Turning the valve off in the Home app. The order stays open until the device has confirmed it. A failed command is tried again. */
  private async switchOff(code: string, service: Service): Promise<void> {
    const run = this.valveRuns.next(code);
    this.stopValveTimers(code);
    this.markOffOpen(code);
    const steps = this.offSteps(code, run);
    let delivery: Delivery;
    try {
      delivery = await steps.send();
    } catch (error) {
      if (steps.isCurrent() && steps.assumedOff?.() === true) {
        // The device is offline and was last reported off. There is nothing to switch off, so the order ends here and does not repeat.
        this.ctx.log.info('%s: the device is offline and was last reported off. The order to turn off ends here.', this.ctx.label(code));
        this.confirmOff(code, service, run);
        return;
      }
      this.retryOff(code, service, 1, run);
      throw error;
    }
    this.settleOff(code, service, 1, run, verifyDelivered(steps, code, delivery));
    const shown = setTimeout(() => {
      this.showActive(code, service, run);
    }, 0);
    shown.unref();
  }

  /**
   * A state "off" never ends a running timer by itself, because it can be old or come from a snapshot. It only makes the plugin ask the Tuya Cloud.
   * When the answer comes back, every condition is checked again right before the timer is cleared.
   */
  private syncValve(code: string, service: Service): void {
    const now = Date.now();
    const asked = {
      reading: this.ctx.flag(code),
      hasEnd: this.valveEnds.has(code),
      offPending: readShutdown(this.ctx.accessory.context, code).offPending,
      startedAt: this.valveStarted.get(code) ?? 0,
      lastCheck: this.valveChecked.get(code) ?? 0,
      now,
    };
    if (!needsOffCheck(asked)) {
      return;
    }
    this.valveChecked.set(code, now);
    const run = this.valveRuns.current(code);
    const ends = this.valveEnds.get(code);
    fetchDeviceStatus(this.ctx.cloud, this.ctx.deviceId)
      .then(status => {
        const clear = mayClearAfterCheck({
          reading: switchReading(status, code),
          runCurrent: this.valveRuns.isCurrent(code, run),
          onUnderway: this.onUnderway.has(code),
          offPending: readShutdown(this.ctx.accessory.context, code).offPending,
          sameEnd: this.valveEnds.get(code) === ends,
        });
        if (clear) {
          this.ctx.log.info('%s: the valve timer ends because the device was turned off outside HomeKit.', this.ctx.label(code));
          this.clearValveTimer(code, service);
        }
      })
      .catch((error: unknown) => {
        this.ctx.log.debug('%s: the state of the device could not be read: %s', this.ctx.label(code), error instanceof Error ? error.message : String(error));
      });
  }

  /**
   * After a restart of Homebridge the stored shutdown decides: the timer continues, the valve is switched off, or nothing is left to do.
   * An open order to switch off is never dropped while the state of the device is not known.
   */
  private resumeValve(code: string, service: Service): void {
    const { endsAt, offPending } = readShutdown(this.ctx.accessory.context, code);
    // The state read at the start is a snapshot. It never ends a stored shutdown, so it is given as not known.
    const action = resumeAction({ endsAt, offPending, on: undefined, now: Date.now() });
    if (action === 'drop') {
      if (endsAt !== undefined || offPending) {
        this.clearValveTimer(code, service);
      }
      return;
    }
    if (action === 'turn-off') {
      this.valveEnds.set(code, endsAt ?? Date.now());
      const run = this.valveRuns.current(code);
      // Right after this accessory is complete: until then it does not know its local connection.
      queueMicrotask(() => {
        this.finishValve(code, service, 1, run);
      });
      return;
    }
    if (endsAt === undefined) {
      return;
    }
    const left = Math.max(1, Math.ceil((endsAt - Date.now()) / 1000));
    this.startValveTimer(code, service, left);
    this.ctx.log.info('%s: the valve timer continues with %d seconds left.', this.ctx.label(code), left);
  }
}
