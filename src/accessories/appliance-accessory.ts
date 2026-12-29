import type { API, PlatformAccessory, Service } from 'homebridge';
import { AlwaysOnWatch, readAlwaysOn } from '../always-on.js';
import type { StopReason } from '../always-on.js';
import { ApplianceWatch, finishMinutes, readMemory } from '../appliance.js';
import type { ApplianceEvent } from '../appliance.js';
import { LeftOnWatch, minutesSetting } from '../left-on.js';
import type { LeftOnMemory } from '../left-on.js';
import { RunMeter, readMeter } from '../run-meter.js';
import type { Run } from '../run-meter.js';
import { runSentence } from '../run-text.js';
import type { EnergyPrice } from '../run-text.js';
import type { Classification } from '../engine/classify.js';
import type { Log } from '../tuya/api.js';
import { SwitchOffOrder } from '../switch-off.js';
import { SwitchOnAgain, readSwitchOn } from '../switch-on.js';
import type { SwitchOnEvent } from '../switch-on.js';
import type { DeviceState } from '../tuya/devices.js';
import type { TuyaDevice } from '../tuya/types.js';
import type { Delivery, Reading } from '../valve-shutdown.js';

/** The "finished" sensor stays on for this long, or until the appliance starts again. */
export const FINISHED_MS = 600_000;
const MEMORY_KEY = 'appliance';
const METER_KEY = 'meter';

const LEFT_ON_KEY = 'leftOn';
const FINISHED_AT_KEY = 'finishedAt';
const ALWAYS_ON_KEY = 'alwaysOn';
const SWITCH_ON_KEY = 'switchOn';
/** The standby is not switched off right now, for example because the power is just rising. Look again after this time. */
const STANDBY_AGAIN_MS = 60_000;

export interface ApplianceSetting {
  applianceWatts?: number;
  applianceMinutes?: number;
  standbyOffMinutes?: number;
  maxOnMinutes?: number;
  maxOnAction?: 'tell' | 'off';
  alwaysOnMinutes?: number;
  alwaysOnAction?: 'tell' | 'on';
}

/** What the plugin does for this outlet. */
export interface ApplianceTasks {
  /** Data point of the power. Undefined if the outlet does not measure it. */
  power: { code: string; divisor: number } | undefined;
  /** Tell when the appliance is running and when it has finished. Needs the power. */
  appliance: boolean;
  leftOn: boolean;
  /** Tell when the appliance has stopped although it should always run. */
  alwaysOn: boolean;
}

/** Why the plugin wants to switch the outlet off. */
type OffReason = 'left-on' | 'standby';

/** How the plugin reaches the outlet. The outlet itself may be in HomeKit or in Matter. */
export interface ApplianceHooks {
  /** Switches it off. */
  send: (code: string) => Promise<Delivery>;
  switchOn: (code: string) => Promise<Delivery>;
  /** Reads the state of the outlet from the Tuya Cloud. */
  read: () => Promise<readonly Reading[]>;
  /** True if the power readings are fresh, which is only sure with a local connection. */
  fresh: () => boolean;
  /** Keeps a finished run for the settings page. */
  record: (run: Run) => void;
  price: EnergyPrice | undefined;
  language: SensorLanguage;
}

/**
 * The important word comes first, because the Home app cuts off long names at the end.
 * HomeKit only allows letters, digits, spaces and a few other characters in a name, so there is no colon.
 */
const LABELS = {
  en: { running: 'Running', finished: 'Finished', leftOn: 'Left on', stopped: 'Stopped' },
  de: { running: 'Läuft', finished: 'Fertig', leftOn: 'Noch an', stopped: 'Steht' },
} as const;
export type SensorLanguage = keyof typeof LABELS;
type Sensor = keyof typeof LABELS['en'];
const SENSORS = Object.keys(LABELS.en) as Sensor[];

/**
 * Sensors for the appliance behind an outlet: it is running, it has finished, the outlet was left on for too long, and it has stopped although it should always run.
 * They are separate from the outlet, which may be in Matter.
 */
export class ApplianceAccessory {
  private readonly watch: ApplianceWatch | undefined;
  private readonly meter: RunMeter | undefined;
  private readonly leftOn: LeftOnWatch | undefined;
  private readonly alwaysOn: AlwaysOnWatch | undefined;
  private readonly onAgain: SwitchOnAgain | undefined;
  private readonly switches: string[];
  private readonly power: { code: string; divisor: number } | undefined;
  private readonly standbyMs: number | undefined;
  private readonly offAfterLimit: boolean;
  private online: boolean;
  private on: boolean | undefined;
  private watts: number | undefined;
  private finished = false;
  private finishedTimer: NodeJS.Timeout | undefined;
  private standbyTimer: NodeJS.Timeout | undefined;
  /** The "left on" sensor stays on for a while after the plugin has switched the outlet off, so it can be seen. */
  private leftOnShown = false;
  private leftOnTimer: NodeJS.Timeout | undefined;
  private readonly order: SwitchOffOrder;
  private orderReason: OffReason = 'left-on';
  private standbyOrdered = false;
  /** Codes of the switches that are on. */
  private onCodes: string[] = [];

  constructor(
    private readonly api: API,
    private readonly log: Log,
    private readonly accessory: PlatformAccessory,
    device: TuyaDevice,
    classification: Classification,
    tasks: ApplianceTasks,
    setting: ApplianceSetting,
    private readonly hooks: ApplianceHooks,
  ) {
    const { Service: S, Characteristic: C } = api.hap;
    this.power = tasks.power;
    this.online = device.online;
    this.switches = classification.capabilities.filter(item => item.kind === 'switch').map(item => item.code);
    this.offAfterLimit = setting.maxOnAction === 'off';
    this.order = new SwitchOffOrder({
      codes: () => this.onCodes,
      send: hooks.send,
      wait: ms => new Promise(done => {
        setTimeout(done, ms).unref();
      }),
      read: hooks.read,
      onOutcome: (off, attempt, reason) => { this.report(off, attempt, reason); },
    });
    const info = accessory.getService(S.AccessoryInformation) ?? accessory.addService(S.AccessoryInformation);
    info
      .setCharacteristic(C.Manufacturer, 'Tuya')
      .setCharacteristic(C.Model, 'Outlet monitor')
      .setCharacteristic(C.SerialNumber, `${device.id}-appliance`);

    const ownWatts = setting.applianceWatts;
    const watts = typeof ownWatts === 'number' && Number.isFinite(ownWatts) && ownWatts > 0 ? ownWatts : undefined;
    if (tasks.power && tasks.appliance) {
      const memory = readMemory(accessory.context[MEMORY_KEY]);
      accessory.context[MEMORY_KEY] = memory;
      this.watch = new ApplianceWatch({ watts, finishMs: finishMinutes(setting.applianceMinutes) * 60_000 }, memory, event => {
        this.handle(event);
      });
      const measured = readMeter(accessory.context[METER_KEY]);
      accessory.context[METER_KEY] = measured;
      this.meter = new RunMeter(measured);
      const standby = minutesSetting(setting.standbyOffMinutes);
      this.standbyMs = standby === undefined ? undefined : standby * 60_000;
    }
    const limit = tasks.leftOn ? minutesSetting(setting.maxOnMinutes) : undefined;
    if (limit !== undefined) {
      const stored = (accessory.context[LEFT_ON_KEY] as Partial<LeftOnMemory> | undefined)?.onSince;
      const memory: LeftOnMemory = { onSince: typeof stored === 'number' ? stored : undefined };
      accessory.context[LEFT_ON_KEY] = memory;
      this.leftOn = new LeftOnWatch(limit * 60_000, memory, () => { this.save(); }, () => { this.tooLong(limit); });
    }
    const pause = tasks.alwaysOn ? minutesSetting(setting.alwaysOnMinutes) : undefined;
    if (pause !== undefined) {
      const memory = readAlwaysOn(accessory.context[ALWAYS_ON_KEY]);
      accessory.context[ALWAYS_ON_KEY] = memory;
      this.alwaysOn = new AlwaysOnWatch({ pauseMs: pause * 60_000, watts, measures: tasks.power !== undefined }, memory, {
        onChange: reason => { this.stopped(reason, pause); },
        onSilent: () => {
          this.log.warn('%s: the outlet has only reported 0 W so far. Very small loads are often reported as 0 W. The plugin can tell if the outlet is off or cannot be reached, but not if the appliance has stopped.', accessory.displayName);
        },
      });
      if (setting.alwaysOnAction === 'on') {
        const stored = readSwitchOn(accessory.context[SWITCH_ON_KEY]);
        accessory.context[SWITCH_ON_KEY] = stored;
        this.onAgain = new SwitchOnAgain({ codes: this.switches, send: hooks.switchOn, onEvent: (event, reason) => { this.switchedOn(event, reason); } }, stored);
      }
    }
    this.setup('running', this.watch !== undefined, () => this.watch?.running === true);
    this.setup('finished', this.watch !== undefined, () => this.finished);
    this.setup('leftOn', this.leftOn !== undefined, () => this.leftOnShown);
    this.setup('stopped', this.alwaysOn !== undefined, () => this.alwaysOn?.stopped === true);
    this.update({ online: device.online, status: device.status });
  }

  /** The limit in watts that is used now. Undefined if the appliance is not watched. */
  get limit(): number | undefined {
    return this.watch?.limit;
  }

  /** How the plugin checks an appliance that should always run. Undefined if it does not. */
  get alwaysOnLimits(): { watts: number | undefined; outletMinutes: number } | undefined {
    return this.alwaysOn && { watts: this.power ? this.alwaysOn.limit : undefined, outletMinutes: this.alwaysOn.outletMs / 60_000 };
  }

  update(state: DeviceState): void {
    this.online = state.online;
    const value = (code: string): unknown => state.status.find(item => item.code === code)?.value;
    const states = this.switches.map(value).filter(item => typeof item === 'boolean');
    const on = states.length > 0 ? states.includes(true) : undefined;
    this.on = state.online ? on : undefined;
    this.onCodes = this.switches.filter(code => value(code) === true);
    if (on === false && this.accessory.context[FINISHED_AT_KEY] !== undefined && state.online) {
      this.forgetStandby();
    }
    if (this.power) {
      const raw = value(this.power.code);
      // An outlet that is off may keep its last power reading, so the switch decides.
      this.watts = on === false ? 0 : typeof raw === 'number' ? raw / this.power.divisor : undefined;
    }
    if (this.watch) {
      this.measure();
      this.watch.update(state.online ? this.watts : undefined, on === false);
      this.planStandby();
    }
    if (this.on === true && this.leftOnShown && this.leftOn?.overdue !== true) {
      this.showLeftOn(false);
    }
    const wasTooLong = this.leftOn?.tooLong === true;
    this.leftOn?.update(this.on);
    if (this.on === true && this.leftOn?.overdue === true) {
      // At once, so that the sensor does not go off for a moment after a restart of Homebridge and report a second time.
      this.leftOnShown = true;
    }
    if (wasTooLong && this.on === false) {
      this.showLeftOn(this.offAfterLimit, FINISHED_MS);
    }
    this.order.update(this.on);
    this.alwaysOn?.update({ reachable: state.online, on, power: this.watts });
    if (!state.online || on !== undefined) {
      this.onAgain?.update(!state.online ? 'away' : on === true ? 'on' : 'off', this.onCodes);
    }
    this.push();
  }

  rename(name: string): void {
    if (this.accessory.displayName === name) {
      return;
    }
    this.accessory.displayName = name;
    for (const sensor of SENSORS) {
      const service = this.accessory.getServiceById(this.api.hap.Service.OccupancySensor, sensor);
      if (service) {
        this.label(service, sensor);
      }
    }
    this.api.updatePlatformAccessories([this.accessory]);
  }

  /** Homebridge stops: what was measured up to now is kept for the next start. */
  close(): void {
    this.dispose();
    this.save();
  }

  dispose(): void {
    this.watch?.stop();
    this.meter?.stop();
    this.leftOn?.stop();
    this.alwaysOn?.stop();
    this.onAgain?.stop();
    this.order.cancel();
    for (const timer of [this.finishedTimer, this.standbyTimer, this.leftOnTimer]) {
      if (timer) {
        clearTimeout(timer);
      }
    }
    this.finishedTimer = undefined;
    this.standbyTimer = undefined;
    this.leftOnTimer = undefined;
  }

  private setup(sensor: Sensor, wanted: boolean, read: () => boolean): void {
    const { Service: S, Characteristic: C } = this.api.hap;
    let service = this.accessory.getServiceById(S.OccupancySensor, sensor);
    if (!wanted) {
      if (service) {
        this.accessory.removeService(service);
      }
      return;
    }
    if (!service) {
      service = this.accessory.addService(S.OccupancySensor, this.labelOf(sensor), sensor);
    }
    this.label(service, sensor);
    service.getCharacteristic(C.OccupancyDetected).onGet(() => this.detected(read()));
    service.getCharacteristic(C.StatusActive).onGet(() => this.active(sensor));
  }

  private labelOf(sensor: Sensor): string {
    return `${LABELS[this.hooks.language][sensor]} ${this.accessory.displayName}`;
  }

  /** Names a sensor. A name that the user has given in the Home app stays. */
  private label(service: Service, sensor: Sensor): void {
    const C = this.api.hap.Characteristic;
    const label = this.labelOf(sensor);
    const before: unknown = service.getCharacteristic(C.Name).value;
    service.addOptionalCharacteristic(C.ConfiguredName);
    const shown: unknown = service.getCharacteristic(C.ConfiguredName).value;
    if (before === label && shown) {
      return;
    }
    service.displayName = label;
    service.updateCharacteristic(C.Name, label);
    if (!shown || shown === before) {
      service.updateCharacteristic(C.ConfiguredName, label);
    }
  }

  /** An outlet that cannot be reached is just what the "stopped" sensor is for, so this one is always active. */
  private active(sensor: Sensor): boolean {
    return this.online || sensor === 'stopped';
  }

  private detected(on: boolean): number {
    const { OCCUPANCY_DETECTED, OCCUPANCY_NOT_DETECTED } = this.api.hap.Characteristic.OccupancyDetected;
    return on ? OCCUPANCY_DETECTED : OCCUPANCY_NOT_DETECTED;
  }

  private push(): void {
    const { Service: S, Characteristic: C } = this.api.hap;
    for (const [sensor, on] of [['running', this.watch?.running === true], ['finished', this.finished], ['leftOn', this.leftOnShown], ['stopped', this.alwaysOn?.stopped === true]] as const) {
      const service = this.accessory.getServiceById(S.OccupancySensor, sensor);
      service?.updateCharacteristic(C.OccupancyDetected, this.detected(on));
      service?.updateCharacteristic(C.StatusActive, this.active(sensor));
    }
  }

  private setFinished(finished: boolean): void {
    this.finished = finished;
    if (this.finishedTimer) {
      clearTimeout(this.finishedTimer);
      this.finishedTimer = undefined;
    }
    if (finished) {
      this.finishedTimer = setTimeout(() => {
        this.setFinished(false);
        this.push();
      }, FINISHED_MS);
      this.finishedTimer.unref();
    }
  }

  /** With `endMs`, the sensor goes off again after this time. */
  private showLeftOn(shown: boolean, endMs?: number): void {
    this.leftOnShown = shown;
    if (this.leftOnTimer) {
      clearTimeout(this.leftOnTimer);
      this.leftOnTimer = undefined;
    }
    if (shown && endMs !== undefined) {
      this.leftOnTimer = setTimeout(() => {
        this.showLeftOn(false);
        this.push();
      }, endMs);
      this.leftOnTimer.unref();
    }
  }

  private stopped(reason: StopReason | undefined, pause: number): void {
    const name = this.accessory.displayName;
    const { outletMinutes, watts } = this.alwaysOnLimits ?? { outletMinutes: pause, watts: undefined };
    if (reason === undefined) {
      this.log.info('%s: everything is fine again, the appliance should run now.', name);
    } else if (reason === 'idle') {
      this.log.warn('%s: should always run, but has used less than %s W for %s minutes.', name, (watts ?? 0).toFixed(1), pause);
    } else {
      this.log.warn(reason === 'off' ? '%s: should always run, but the outlet has been off for %s minutes.' : '%s: should always run, but the outlet cannot be reached for %s minutes. Is the power gone?', name, outletMinutes);
    }
    this.push();
    this.save();
  }

  private switchedOn(event: SwitchOnEvent, reason: string): void {
    const name = this.accessory.displayName;
    if (event === 'waiting') {
      this.log.info('%s: should always run, but is switched off. The plugin switches it on again in one minute.', name);
    } else if (event === 'done') {
      this.log.info('%s: switched on again by the plugin. To keep it off, switch it off once more within 10 minutes.', name);
    } else if (event === 'stays-off') {
      this.log.warn('%s: was switched off again shortly after the plugin had switched it on, so it stays off. The plugin helps again after somebody has switched it on.', name);
    } else if (event === 'failed') {
      this.log.warn('%s: could not be switched on again (%s). The plugin tries again.', name, reason);
    } else {
      this.log.warn('%s: could not be switched on again so far. Please check the outlet. The plugin keeps trying every 15 minutes.', name);
    }
    this.save();
  }

  private tooLong(minutes: number): void {
    this.log.info(this.offAfterLimit ? '%s: on for more than %s minutes. The plugin switches it off.' : '%s: on for more than %s minutes.', this.accessory.displayName, minutes);
    this.showLeftOn(true);
    this.push();
    if (this.offAfterLimit) {
      this.switchOff('left-on');
    }
  }

  private switchOff(reason: OffReason): void {
    this.orderReason = reason;
    this.order.start();
  }

  private report(off: boolean, attempt: number, reason: string): void {
    const name = this.accessory.displayName;
    if (off) {
      this.log.info('%s: switched off by the plugin. The outlet confirmed it.', name);
    } else if (attempt === 1 || attempt === 10) {
      this.log.warn('%s: could not be switched off yet (attempt %d: %s). The plugin tries again.', name, attempt, reason);
    } else {
      this.log.debug('%s: could not be switched off yet (attempt %d: %s)', name, attempt, reason);
    }
  }

  private forgetStandby(): void {
    this.standbyOrdered = false;
    if (this.standbyTimer) {
      clearTimeout(this.standbyTimer);
      this.standbyTimer = undefined;
    }
    if (this.accessory.context[FINISHED_AT_KEY] !== undefined) {
      this.accessory.context[FINISHED_AT_KEY] = undefined;
      this.save();
    }
  }

  /** Waits for the end of the standby time. It counts from the end of the last run, also over a restart. */
  private planStandby(): void {
    const finishedAt: unknown = this.accessory.context[FINISHED_AT_KEY];
    if (this.standbyMs === undefined || this.standbyTimer || this.standbyOrdered || typeof finishedAt !== 'number') {
      return;
    }
    this.waitForStandby(Math.max(0, Math.min(finishedAt, Date.now()) + this.standbyMs - Date.now()));
  }

  private waitForStandby(ms: number): void {
    this.standbyTimer = setTimeout(() => {
      this.standbyTimer = undefined;
      const idle = this.watch !== undefined && !this.watch.running && this.watts !== undefined && this.watts < this.watch.limit;
      if (this.on !== true || !idle || !this.hooks.fresh()) {
        // Better too late than in the middle of a run: without a fresh reading the outlet stays on.
        this.waitForStandby(STANDBY_AGAIN_MS);
        return;
      }
      this.log.info('%s: finished and in standby. The plugin switches the outlet off.', this.accessory.displayName);
      this.standbyOrdered = true;
      this.switchOff('standby');
    }, ms);
    this.standbyTimer.unref();
  }

  private measure(): void {
    if (this.watch) {
      const power = this.online ? this.watts : undefined;
      this.meter?.update(power, power !== undefined && power >= this.watch.limit, this.watch.running, this.hooks.fresh());
    }
  }

  private save(): void {
    this.api.updatePlatformAccessories([this.accessory]);
  }

  private handle(event: ApplianceEvent): void {
    const name = this.accessory.displayName;
    const limit = (this.limit ?? 0).toFixed(1);
    if (event === 'silent') {
      this.log.warn('%s: the outlet is on but reports 0 W. Very small loads are often reported as 0 W, and then the plugin cannot tell whether the appliance is running.', name);
      return;
    }
    if (event === 'learned') {
      this.log.debug('%s: the appliance counts as running from %s W', name, limit);
    } else {
      this.setFinished(event === 'finished');
      if (event === 'started') {
        this.log.info('%s: the appliance is running (more than %s W)', name, limit);
      } else {
        const run = this.meter?.finish();
        this.log.info('%s: the appliance has finished (less than %s W).%s', name, limit, run ? ` ${runSentence(run, this.hooks.price)}` : '');
        if (run) {
          this.hooks.record(run);
        }
      }
      if (event === 'started') {
        this.forgetStandby();
        if (this.order.open && this.orderReason === 'standby') {
          this.order.cancel();
        }
      } else if (this.standbyMs !== undefined && this.on === true) {
        this.accessory.context[FINISHED_AT_KEY] = Date.now();
        this.planStandby();
      }
    }
    this.push();
    this.save();
  }
}
