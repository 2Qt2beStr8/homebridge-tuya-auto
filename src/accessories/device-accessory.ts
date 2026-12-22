import type { API, Characteristic, CharacteristicValue, PlatformAccessory, Service } from 'homebridge';
import { coalesce } from '../coalesce.js';
import { convert, isAlarm } from '../engine/classify.js';
import type { Capability, Classification, LightColor, Range } from '../engine/classify.js';
import { renamedLabel } from '../naming.js';
import { pruneServices, serviceKey } from './service-prune.js';
import { isRepeatedCommand } from '../repeat.js';
import type { LastCommand } from '../repeat.js';
import type { Log, TuyaApi } from '../tuya/api.js';
import { fetchDeviceStatus, sendCommands } from '../tuya/devices.js';
import type { DeviceState } from '../tuya/devices.js';
import type { DeviceStatus, SchemaEntry, TuyaDevice } from '../tuya/types.js';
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

type Value = string | number | boolean;
type Of<K extends Capability['kind']> = Extract<Capability, { kind: K }>;
type Read = () => CharacteristicValue | undefined;
type LightCapability = Of<'light'>;
type CoverCapability = Of<'cover'>;
interface Hsv {
  h: number;
  s: number;
  v: number;
}

const BATTERY_LEVEL_BY_STATE: Record<string, number> = { low: 10, middle: 50, high: 100 };
const LOW_BATTERY_PERCENT = 20;
const MIRED_MIN = 140;
const MIRED_MAX = 500;
const COLOR_DEBOUNCE_MS = 150;
const COVER_POSITION_KEY = '__position';
const EVE = {
  volts: 'E863F10A-079E-48FF-8F27-9C2605A29F52',
  amperes: 'E863F126-079E-48FF-8F27-9C2605A29F52',
  watts: 'E863F10D-079E-48FF-8F27-9C2605A29F52',
} as const;

function pause(ms: number): Promise<void> {
  return new Promise<void>(resolve => {
    setTimeout(resolve, ms).unref();
  });
}

export class DeviceAccessory {
  /** Sends a command over the local connection. Resolves to false if the cloud has to be used. Set by the platform. */
  public localCommand: ((code: string, value: Value) => Promise<boolean>) | undefined;
  private readonly values = new Map<string, Value>();
  private readonly updaters: (() => void)[] = [];
  private readonly Service: typeof Service;
  private readonly Characteristic: typeof Characteristic;
  private readonly deviceId: string;
  private readonly schema: SchemaEntry[];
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
  private name: string;
  private online: boolean;
  private pendingColor: { h?: number; s?: number } = {};
  private colorTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly api: API,
    private readonly cloud: TuyaApi,
    private readonly log: Log,
    private readonly accessory: PlatformAccessory,
    device: TuyaDevice,
    private readonly classification: Classification,
    private readonly valve = false,
  ) {
    this.Service = api.hap.Service;
    this.Characteristic = api.hap.Characteristic;
    this.deviceId = device.id;
    this.schema = device.schema;
    this.name = device.name;
    this.online = device.online;
    this.apply(device.status);
    this.setupInformation(device);
    this.setupSwitches();
    this.setupMetering();
    this.setupLight();
    this.setupCover();
    this.setupAlarms();
    this.setupTemperature();
    this.setupHumidity();
    this.setupBattery();
    this.pruneStaleServices();
    this.logMeasurements();
  }

  update(state: DeviceState): void {
    const previous = this.switchStates();
    this.online = state.online;
    this.apply(state.status);
    this.logSwitchChanges(previous);
    this.logMeasurements();
    for (const push of this.updaters) {
      push();
    }
  }

  /**
   * Applies the device name from Tuya to the cached accessory and its services. Does nothing if the name is unchanged.
   * The Home app keeps the name it stored, so ConfiguredName is set as well, but only when the Tuya name really changed.
   */
  rename(name: string): void {
    const previous = this.accessory.displayName;
    this.name = name;
    if (previous === name) {
      return;
    }
    this.accessory.displayName = name;
    for (const service of this.accessory.services) {
      const isInformation = service.UUID === this.Service.AccessoryInformation.UUID;
      const label = isInformation ? name : renamedLabel(service.displayName, previous, name);
      if (label !== service.displayName) {
        service.displayName = label;
        service.updateCharacteristic(this.Characteristic.Name, label);
        if (!isInformation) {
          service.addOptionalCharacteristic(this.Characteristic.ConfiguredName);
          service.updateCharacteristic(this.Characteristic.ConfiguredName, label);
        }
      }
    }
    this.api.updatePlatformAccessories([this.accessory]);
    this.log.info('Renamed "%s" to "%s".', previous, name);
  }

  private logMeasurements(): void {
    const power = this.find('power');
    const voltage = this.find('voltage');
    const current = this.find('current');
    const energy = this.find('energy');
    const parts: string[] = [];
    const watts = power ? this.number(power.code, power.divisor) : undefined;
    const volts = voltage ? this.number(voltage.code, voltage.divisor) : undefined;
    const amperes = current ? this.number(current.code, current.divisor) : undefined;
    const kilowattHours = energy ? this.number(energy.code, energy.divisor) : undefined;
    if (watts !== undefined) {
      parts.push(`${watts.toFixed(1)} W`);
    }
    if (volts !== undefined) {
      parts.push(`${volts.toFixed(1)} V`);
    }
    if (amperes !== undefined) {
      parts.push(`${amperes.toFixed(3)} A`);
    }
    if (kilowattHours !== undefined && energy) {
      parts.push(`${energy.code} ${kilowattHours.toFixed(3)} kWh`);
    }
    if (parts.length > 0) {
      this.log.debug('%s: %s', this.name, parts.join(', '));
    }
  }

  private switchStates(): Map<string, boolean | undefined> {
    const result = new Map<string, boolean | undefined>();
    for (const capability of this.classification.capabilities) {
      if (capability.kind === 'switch' || capability.kind === 'light') {
        result.set(capability.code, this.flag(capability.code));
      }
    }
    return result;
  }

  private logSwitchChanges(previous: Map<string, boolean | undefined>): void {
    for (const [code, before] of previous) {
      const after = this.flag(code);
      if (before !== undefined && after !== undefined && before !== after) {
        this.log.info('%s: turned %s (changed outside HomeKit)', this.label(code), after ? 'on' : 'off');
      }
    }
  }

  private label(code: string): string {
    const switches = this.classification.capabilities.filter(c => c.kind === 'switch');
    const index = switches.findIndex(c => c.code === code);
    return switches.length > 1 && index >= 0 ? `${this.name} ${index + 1}` : this.name;
  }

  private apply(status: DeviceStatus[]): void {
    for (const item of status) {
      this.values.set(item.code, item.value);
    }
  }

  private failure(): Error {
    return new this.api.hap.HapStatusError(this.api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }

  private number(code: string, divisor: number): number | undefined {
    const value = this.values.get(code);
    return typeof value === 'number' ? convert(value, divisor) : undefined;
  }

  private text(code: string): string | undefined {
    const value = this.values.get(code);
    return typeof value === 'string' ? value : undefined;
  }

  private flag(code: string): boolean | undefined {
    const value = this.values.get(code);
    return typeof value === 'boolean' ? value : undefined;
  }

  private find<K extends Capability['kind']>(kind: K): Of<K> | undefined {
    return this.classification.capabilities.find((c): c is Of<K> => c.kind === kind);
  }

  private fraction(range: Range): number | undefined {
    const value = this.number(range.code, range.divisor);
    if (value === undefined) {
      return undefined;
    }
    const span = range.max - range.min;
    return span <= 0 ? 0 : Math.min(1, Math.max(0, (value - range.min) / span));
  }

  private rawValue(range: Range, fraction: number): number {
    const clamped = Math.min(1, Math.max(0, fraction));
    return Math.round((range.min + clamped * (range.max - range.min)) * range.divisor);
  }

  private bind(characteristic: Characteristic, read: Read, write?: (value: CharacteristicValue) => Promise<void>): void {
    characteristic.onGet(() => {
      const value = read();
      if (!this.online || value === undefined) {
        throw this.failure();
      }
      return value;
    });
    if (write) {
      characteristic.onSet(write);
    }
    this.updaters.push(() => {
      const value = this.online ? read() : undefined;
      if (value !== undefined) {
        characteristic.updateValue(value);
      }
    });
  }

  /** Tries the local connection first. If the device does not confirm, the Tuya cloud is used. */
  private async sendLocally(code: string, value: Value): Promise<boolean> {
    if (!this.localCommand) {
      return false;
    }
    try {
      return await this.localCommand(code, value);
    } catch (error) {
      this.log.debug('%s: local command failed: %s', this.name, error instanceof Error ? error.message : String(error));
      return false;
    }
  }

  /**
   * With force, the cloud is tried even if it reports the device as offline. The plugin uses that to switch a valve off.
   * With proceed, nothing is sent if proceed says no. It is checked before the local try and again right before the cloud command.
   * With optimistic set to false, the stored value stays as it is until the device reports a new one.
   * Resolves with how the command was delivered: 'local' means the device confirmed it, 'cloud' means the Tuya Cloud only accepted it.
   */
  private async command(code: string, value: Value, options: { force?: boolean; optimistic?: boolean; proceed?: () => boolean } = {}): Promise<Delivery> {
    const dropped = 'the command was dropped because a newer run has started';
    if (options.proceed && !options.proceed()) {
      throw new Error(dropped);
    }
    const local = await this.sendLocally(code, value);
    if (!local) {
      if (options.proceed && !options.proceed()) {
        throw new Error(dropped);
      }
      if (!this.online) {
        if (options.force !== true) {
          this.log.warn('%s: cannot send %s, device is offline.', this.name, code);
          throw this.failure();
        }
        this.log.debug('%s: the cloud reports the device as offline. Trying to send %s anyway.', this.name, code);
      }
      try {
        await sendCommands(this.cloud, this.deviceId, [{ code, value }]);
      } catch (error) {
        this.log.warn('%s: command %s failed: %s', this.name, code, error instanceof Error ? error.message : String(error));
        throw this.failure();
      }
    }
    if (options.optimistic !== false) {
      this.values.set(code, value);
    }
    const source = local ? 'HomeKit, local' : 'HomeKit';
    if (options.optimistic === false && !local) {
      this.log.info('%s: the Tuya Cloud accepted the command to turn off. Waiting for the device to confirm it.', this.label(code));
    } else if (typeof value === 'boolean') {
      this.log.info('%s: turned %s (%s)', this.label(code), value ? 'on' : 'off', source);
    } else {
      this.log.info('%s: set %s to %s (%s)', this.name, code, String(value), source);
    }
    return local ? 'local' : 'cloud';
  }

  /** Removes services left behind when the Tuya schema changes the device classification. */
  private pruneStaleServices(): void {
    const keep = new Set<string>([serviceKey(this.Service.AccessoryInformation.UUID)]);
    const outlet = this.classification.kind === 'outlet';
    for (const toggle of this.classification.capabilities.filter((c): c is Of<'switch'> => c.kind === 'switch')) {
      const service = this.valve && !outlet ? this.Service.Valve : outlet ? this.Service.Outlet : this.Service.Switch;
      keep.add(serviceKey(service.UUID, toggle.code));
    }
    if (this.find('light')) keep.add(serviceKey(this.Service.Lightbulb.UUID));
    if (this.find('cover')) keep.add(serviceKey(this.Service.WindowCovering.UUID));
    if (this.find('temperature')) keep.add(serviceKey(this.Service.TemperatureSensor.UUID));
    if (this.find('humidity')) keep.add(serviceKey(this.Service.HumiditySensor.UUID));
    if (this.find('battery-level') || this.find('battery-state')) keep.add(serviceKey(this.Service.Battery.UUID));
    for (const alarm of this.classification.capabilities.filter(isAlarm)) {
      const service = alarm.kind === 'contact'
        ? this.Service.ContactSensor
        : alarm.kind === 'motion'
          ? this.Service.MotionSensor
          : alarm.kind === 'leak'
            ? this.Service.LeakSensor
            : this.Service.SmokeSensor;
      keep.add(serviceKey(service.UUID));
    }
    pruneServices(this.accessory, keep);
  }

  private setupInformation(device: TuyaDevice): void {
    const info = this.accessory.getService(this.Service.AccessoryInformation) ?? this.accessory.addService(this.Service.AccessoryInformation);
    info.setCharacteristic(this.Characteristic.Manufacturer, 'Tuya');
    info.setCharacteristic(this.Characteristic.Model, device.productName || device.category || 'Device');
    info.setCharacteristic(this.Characteristic.SerialNumber, device.id);
  }

  private setupSwitches(): void {
    const switches = this.classification.capabilities.filter((c): c is Of<'switch'> => c.kind === 'switch');
    const outlet = this.classification.kind === 'outlet';
    const power = this.find('power');
    switches.forEach((toggle, index) => {
      const name = switches.length > 1 ? `${this.name} ${index + 1}` : this.name;
      if (this.valve && !outlet) {
        this.setupValve(toggle, name);
        return;
      }
      const staleValve = this.accessory.getServiceById(this.Service.Valve, toggle.code);
      if (staleValve) {
        this.accessory.removeService(staleValve);
      }
      const service = outlet
        ? (this.accessory.getServiceById(this.Service.Outlet, toggle.code) ?? this.accessory.addService(this.Service.Outlet, name, toggle.code))
        : (this.accessory.getServiceById(this.Service.Switch, toggle.code) ?? this.accessory.addService(this.Service.Switch, name, toggle.code));
      this.bind(
        service.getCharacteristic(this.Characteristic.On),
        () => this.flag(toggle.code),
        async value => {
          await this.command(toggle.code, Boolean(value));
        },
      );
      if (outlet) {
        this.bind(service.getCharacteristic(this.Characteristic.OutletInUse), () => {
          const watts = power ? this.number(power.code, power.divisor) : undefined;
          return watts === undefined ? this.flag(toggle.code) : watts > 0;
        });
      }
    });
  }

  private valveState(code: string, on: number, off: number): number | undefined {
    const value = this.flag(code);
    if (value === undefined) {
      return undefined;
    }
    return value ? on : off;
  }

  /** Irrigation valve with the timer of the Home app. The plugin switches the device off when the time is over. */
  private setupValve(toggle: Of<'switch'>, name: string): void {
    const C = this.Characteristic;
    const code = toggle.code;
    const staleSwitch = this.accessory.getServiceById(this.Service.Switch, code);
    if (staleSwitch) {
      this.accessory.removeService(staleSwitch);
    }
    const service = this.accessory.getServiceById(this.Service.Valve, code) ?? this.accessory.addService(this.Service.Valve, name, code);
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

    this.bind(
      service.getCharacteristic(C.Active),
      () => this.valveState(code, C.Active.ACTIVE, C.Active.INACTIVE),
      async value => {
        await this.setValve(code, service, Number(value) === C.Active.ACTIVE);
      },
    );
    this.bind(service.getCharacteristic(C.InUse), () => this.valveState(code, C.InUse.IN_USE, C.InUse.NOT_IN_USE));
    this.updaters.push(() => {
      this.syncValve(code, service);
    });
    this.resumeValve(code, service);
  }

  private valveDuration(code: string): number {
    const stored = this.accessory.context[`valveDuration:${code}`];
    return typeof stored === 'number' ? clampDuration(stored) : VALVE_DEFAULT_SECONDS;
  }

  /** An open order to switch the valve off is not touched by a new duration. The pump is still running and has to be switched off first. */
  private changeDuration(code: string, service: Service, requested: number): void {
    const seconds = clampDuration(requested);
    this.accessory.context[`valveDuration:${code}`] = seconds;
    this.api.updatePlatformAccessories([this.accessory]);
    if (seconds !== requested) {
      service.updateCharacteristic(this.Characteristic.SetDuration, seconds);
    }
    if (this.valveEnds.has(code) && this.flag(code) === true && !readShutdown(this.accessory.context, code).offPending) {
      this.startValveTimer(code, service, seconds);
      this.sendCountdown(code, seconds).catch(() => undefined);
    }
  }

  /** The countdown of the device lets it switch off by itself, even if Homebridge stops. Devices without one rely on the timer of the plugin. */
  private async sendCountdown(code: string, seconds: number): Promise<void> {
    const countdown = countdownFor(this.schema, code);
    const value = countdown ? countdownValue(countdown, seconds) : undefined;
    if (!countdown || value === undefined) {
      return;
    }
    try {
      await sendCommands(this.cloud, this.deviceId, [{ code: countdown.code, value }]);
      this.log.debug('%s: countdown %s of the device set to %d', this.name, countdown.code, value);
    } catch (error) {
      this.log.debug('%s: countdown %s could not be set: %s', this.name, countdown.code, error instanceof Error ? error.message : String(error));
    }
  }

  /** The Home app can send the same switch command several times. Commands that overlap in time run once. */
  private setValve(code: string, service: Service, on: boolean): Promise<void> {
    return coalesce(this.valveCalls, `${code}:${on ? 'on' : 'off'}`, () => this.applyValve(code, service, on));
  }

  /** A command that repeats the one before within a few seconds is ignored, also when the first one has already finished. */
  private async applyValve(code: string, service: Service, on: boolean): Promise<void> {
    if (isRepeatedCommand(this.valveLast.get(code), on, Date.now())) {
      this.log.debug('%s: repeated command ignored', this.label(code));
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
    const C = this.Characteristic;
    if (!on) {
      await this.switchOff(code, service);
      return;
    }
    this.valveRuns.next(code);
    this.onUnderway.add(code);
    try {
      await this.command(code, true);
    } catch (error) {
      this.resumeOffAfterFailedOn(code, service);
      throw error;
    } finally {
      this.onUnderway.delete(code);
    }
    const seconds = this.valveDuration(code);
    this.valveStarted.set(code, Date.now());
    this.startValveTimer(code, service, seconds);
    this.log.info('%s: valve opened for %d seconds (HomeKit)', this.label(code), seconds);
    await this.sendCountdown(code, seconds);
    service.updateCharacteristic(C.InUse, C.InUse.IN_USE);
  }

  /** The command to turn on failed. An open order to turn off must not be lost, so its attempts start again with the new run. */
  private resumeOffAfterFailedOn(code: string, service: Service): void {
    if (!readShutdown(this.accessory.context, code).offPending) {
      return;
    }
    this.stopValveTimers(code);
    this.retryOff(code, service, 1, this.valveRuns.current(code));
  }

  /** Saves the cache of the accessory. Homebridge does not report if the file was written, so only an error that is thrown is found. */
  private store(): void {
    this.api.updatePlatformAccessories([this.accessory]);
  }

  /** Tells the result of a save of the shutdown data. The restart protection only counts as saved after a save that worked. */
  private reportProtection(code: string, result: PersistResult): void {
    if (!result.ok) {
      const reason = result.error ?? 'unknown error';
      if (this.valveSaved.get(code) !== false) {
        this.log.error('%s', restartProtectionMessage(this.label(code), reason));
      } else {
        this.log.debug('%s: the restart protection could not be saved again: %s', this.label(code), reason);
      }
      this.valveSaved.set(code, false);
      return;
    }
    if (this.valveSaved.get(code) === false) {
      this.log.info('%s: the restart protection of the valve is saved now.', this.label(code));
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
    const result = replaceShutdown(this.accessory.context, code, ends, () => {
      this.store();
    });
    if (!result.ok) {
      const restored = tryPersist(() => {
        this.store();
      });
      if (!restored.ok) {
        this.log.warn('%s: the old shutdown data could not be saved again after the failed save: %s', this.label(code), restored.error ?? 'unknown error');
      }
    }
    this.reportProtection(code, result);
    service.updateCharacteristic(this.Characteristic.RemainingDuration, seconds);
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
    const stored = readShutdown(this.accessory.context, code);
    if (stored.endsAt !== undefined || stored.offPending) {
      clearShutdown(this.accessory.context, code);
      const result = tryPersist(() => {
        this.store();
      });
      if (!result.ok) {
        this.log.warn('%s: the cleared valve timer could not be saved (%s). After a restart of Homebridge the plugin may switch the valve off once.', this.label(code), result.error ?? 'unknown error');
      }
    }
    service?.updateCharacteristic(this.Characteristic.RemainingDuration, 0);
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
      this.log.info('%s: the timer ended, turning off.', this.label(code));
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
      saveOffPending(this.accessory.context, code, Date.now(), () => {
        this.store();
      }),
    );
  }

  /** The steps of one attempt to turn off. Nothing is sent if the run is outdated or a command to turn on is under way. */
  private offSteps(code: string, run: number): OffSteps {
    return {
      send: () => this.command(code, false, { force: true, optimistic: false, proceed: () => this.valveRuns.isCurrent(code, run) && !this.onUnderway.has(code) }),
      wait: pause,
      read: () => fetchDeviceStatus(this.cloud, this.deviceId),
      isCurrent: () => this.valveRuns.isCurrent(code, run),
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
        this.log.debug('%s: the attempt to turn off ended with an error: %s', this.label(code), error instanceof Error ? error.message : String(error));
      });
  }

  /** The device is confirmed off, by its own local report or by the Tuya Cloud when asked. Only then the order ends. */
  private confirmOff(code: string, service: Service, run: number): void {
    if (!this.valveRuns.isCurrent(code, run)) {
      return;
    }
    const C = this.Characteristic;
    this.values.set(code, false);
    this.log.debug('%s: the device is confirmed off.', this.label(code));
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
      this.log.error('%s: could not turn off after %d attempts. The plugin keeps trying every 5 minutes until the device is off. Please check the device.', this.label(code), attempt);
    } else if (attempt > VALVE_OFF_ATTEMPTS && (attempt - VALVE_OFF_ATTEMPTS) % 12 === 0) {
      this.log.warn('%s: the device is still not confirmed off after %d attempts. The plugin keeps trying every 5 minutes.', this.label(code), attempt);
    }
    const delay = offRetryDelay(attempt);
    this.log.debug('%s: the device is not confirmed off. The next attempt is in %d seconds.', this.label(code), Math.round(delay / 1000));
    const retry = setTimeout(() => {
      this.valveTimers.delete(code);
      this.finishValve(code, service, attempt + 1, run);
    }, delay);
    retry.unref();
    this.valveTimers.set(code, retry);
  }

  /** The Home app stores the value it wrote. As long as the device has not confirmed off, the valve is shown as active. */
  private showActive(code: string, service: Service, run: number): void {
    if (this.valveRuns.isCurrent(code, run) && readShutdown(this.accessory.context, code).offPending) {
      service.updateCharacteristic(this.Characteristic.Active, this.Characteristic.Active.ACTIVE);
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
      reading: this.flag(code),
      hasEnd: this.valveEnds.has(code),
      offPending: readShutdown(this.accessory.context, code).offPending,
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
    fetchDeviceStatus(this.cloud, this.deviceId)
      .then(status => {
        const clear = mayClearAfterCheck({
          reading: switchReading(status, code),
          runCurrent: this.valveRuns.isCurrent(code, run),
          onUnderway: this.onUnderway.has(code),
          offPending: readShutdown(this.accessory.context, code).offPending,
          sameEnd: this.valveEnds.get(code) === ends,
        });
        if (clear) {
          this.clearValveTimer(code, service);
        }
      })
      .catch((error: unknown) => {
        this.log.debug('%s: the state of the device could not be read: %s', this.label(code), error instanceof Error ? error.message : String(error));
      });
  }

  /**
   * After a restart of Homebridge the stored shutdown decides: the timer continues, the valve is switched off, or nothing is left to do.
   * An open order to switch off is never dropped while the state of the device is not known.
   */
  private resumeValve(code: string, service: Service): void {
    const { endsAt, offPending } = readShutdown(this.accessory.context, code);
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
      this.finishValve(code, service, 1);
      return;
    }
    if (endsAt === undefined) {
      return;
    }
    const left = Math.max(1, Math.ceil((endsAt - Date.now()) / 1000));
    this.startValveTimer(code, service, left);
    this.log.info('%s: the valve timer continues with %d seconds left.', this.label(code), left);
  }

  private custom(service: Service, name: string, uuid: string): Characteristic {
    const existing = service.characteristics.find(c => c.UUID === uuid);
    if (existing) {
      return existing;
    }
    const { Formats, Perms } = this.api.hap;
    const characteristic = new this.Characteristic(name, uuid, {
      format: Formats.FLOAT,
      perms: [Perms.PAIRED_READ, Perms.NOTIFY],
      minValue: 0,
      maxValue: 1_000_000,
      minStep: 0.001,
    });
    service.addCharacteristic(characteristic);
    return characteristic;
  }

  private setupMetering(): void {
    if (this.classification.kind !== 'outlet') {
      return;
    }
    const toggle = this.find('switch');
    const service = toggle ? this.accessory.getServiceById(this.Service.Outlet, toggle.code) : undefined;
    if (!service) {
      return;
    }
    const power = this.find('power');
    const voltage = this.find('voltage');
    const current = this.find('current');
    if (power) {
      this.bind(this.custom(service, 'Watts', EVE.watts), () => this.number(power.code, power.divisor));
    }
    if (voltage) {
      this.bind(this.custom(service, 'Volts', EVE.volts), () => this.number(voltage.code, voltage.divisor));
    }
    if (current) {
      this.bind(this.custom(service, 'Amperes', EVE.amperes), () => this.number(current.code, current.divisor));
    }
  }

  private colorValue(color: LightColor): Hsv | undefined {
    const raw = this.text(color.code);
    if (raw === undefined) {
      return undefined;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'object' && parsed !== null) {
        const { h, s, v } = parsed as Record<string, unknown>;
        if (typeof h === 'number' && typeof s === 'number' && typeof v === 'number') {
          return { h, s, v };
        }
      }
    } catch {
      return undefined;
    }
    return undefined;
  }

  private inColourMode(light: LightCapability): boolean {
    return light.workMode !== undefined && this.text(light.workMode) === 'colour';
  }

  private brightnessFromColor(light: LightCapability): boolean {
    return light.color !== undefined && (this.inColourMode(light) || light.brightness === undefined);
  }

  private brightnessPercent(light: LightCapability): number | undefined {
    if (light.color && this.brightnessFromColor(light)) {
      const value = this.colorValue(light.color);
      return value === undefined ? undefined : Math.round(Math.min(1, value.v / light.color.max) * 100);
    }
    if (light.brightness) {
      const fraction = this.fraction(light.brightness);
      return fraction === undefined ? undefined : Math.round(fraction * 100);
    }
    return undefined;
  }

  private async setBrightness(light: LightCapability, percent: number): Promise<void> {
    const fraction = Math.max(1, percent) / 100;
    if (light.color && this.brightnessFromColor(light)) {
      await this.setColor(light, { v: Math.round(fraction * light.color.max) });
      return;
    }
    if (light.brightness) {
      await this.command(light.brightness.code, this.rawValue(light.brightness, fraction));
    }
  }

  private async setMode(light: LightCapability, mode: 'white' | 'colour'): Promise<void> {
    if (light.workMode === undefined || this.text(light.workMode) === mode) {
      return;
    }
    try {
      await sendCommands(this.cloud, this.deviceId, [{ code: light.workMode, value: mode }]);
      this.values.set(light.workMode, mode);
    } catch (error) {
      this.log.debug('%s: could not switch mode to %s: %s', this.name, mode, error instanceof Error ? error.message : String(error));
    }
  }

  private async setColor(light: LightCapability, change: { h?: number; s?: number; v?: number }): Promise<void> {
    const color = light.color;
    if (!color) {
      return;
    }
    const current = this.colorValue(color) ?? { h: 0, s: 0, v: color.max };
    const next: Hsv = { h: change.h ?? current.h, s: change.s ?? current.s, v: change.v ?? current.v };
    await this.command(color.code, JSON.stringify(next));
    if (change.v === undefined) {
      await this.setMode(light, 'colour');
    }
  }

  private queueColor(light: LightCapability, change: { h?: number; s?: number }): void {
    this.pendingColor = { ...this.pendingColor, ...change };
    if (this.colorTimer) {
      clearTimeout(this.colorTimer);
    }
    this.colorTimer = setTimeout(() => {
      const pending = this.pendingColor;
      this.pendingColor = {};
      this.setColor(light, pending).catch((error: unknown) => {
        this.log.warn('%s: colour change failed: %s', this.name, error instanceof Error ? error.message : String(error));
      });
    }, COLOR_DEBOUNCE_MS);
    this.colorTimer.unref();
  }

  private setupLight(): void {
    const light = this.find('light');
    if (!light) {
      return;
    }
    const C = this.Characteristic;
    const service = this.accessory.getService(this.Service.Lightbulb) ?? this.accessory.addService(this.Service.Lightbulb, this.name);
    this.bind(
      service.getCharacteristic(C.On),
      () => this.flag(light.code),
      async value => {
        await this.command(light.code, Boolean(value));
      },
    );
    if (light.brightness || light.color) {
      this.bind(
        service.getCharacteristic(C.Brightness),
        () => this.brightnessPercent(light),
        async value => {
          await this.setBrightness(light, Number(value));
        },
      );
    }
    const colorTemp = light.colorTemp;
    if (colorTemp) {
      const characteristic = service.getCharacteristic(C.ColorTemperature);
      characteristic.setProps({ minValue: MIRED_MIN, maxValue: MIRED_MAX });
      this.bind(
        characteristic,
        () => {
          const fraction = this.fraction(colorTemp);
          return fraction === undefined ? undefined : Math.round(MIRED_MAX - fraction * (MIRED_MAX - MIRED_MIN));
        },
        async value => {
          const fraction = (MIRED_MAX - Number(value)) / (MIRED_MAX - MIRED_MIN);
          await this.command(colorTemp.code, this.rawValue(colorTemp, fraction));
          await this.setMode(light, 'white');
        },
      );
    }
    const color = light.color;
    if (color) {
      this.bind(
        service.getCharacteristic(C.Hue),
        () => this.colorValue(color)?.h,
        async value => {
          this.queueColor(light, { h: Math.round(Number(value)) });
          await Promise.resolve();
        },
      );
      this.bind(
        service.getCharacteristic(C.Saturation),
        () => {
          const value = this.colorValue(color);
          return value === undefined ? undefined : Math.round(Math.min(1, value.s / color.max) * 100);
        },
        async value => {
          this.queueColor(light, { s: Math.round((Number(value) / 100) * color.max) });
          await Promise.resolve();
        },
      );
    }
  }

  private coverPosition(cover: CoverCapability, which: 'current' | 'target'): number | undefined {
    const range = which === 'current' ? (cover.current ?? cover.target) : (cover.target ?? cover.current);
    if (!range) {
      const stored = this.values.get(COVER_POSITION_KEY);
      return typeof stored === 'number' ? stored : 100;
    }
    const fraction = this.fraction(range);
    return fraction === undefined ? undefined : Math.round((1 - fraction) * 100);
  }

  private async setCover(cover: CoverCapability, position: number): Promise<void> {
    if (cover.target) {
      await this.command(cover.target.code, this.rawValue(cover.target, 1 - position / 100));
      return;
    }
    if (cover.command) {
      const open = position >= 50;
      await this.command(cover.command.code, open ? cover.command.open : cover.command.close);
      this.values.set(COVER_POSITION_KEY, open ? 100 : 0);
      return;
    }
    throw this.failure();
  }

  private setupCover(): void {
    const cover = this.find('cover');
    if (!cover) {
      return;
    }
    const C = this.Characteristic;
    const service = this.accessory.getService(this.Service.WindowCovering) ?? this.accessory.addService(this.Service.WindowCovering, this.name);
    this.bind(service.getCharacteristic(C.CurrentPosition), () => this.coverPosition(cover, 'current'));
    this.bind(
      service.getCharacteristic(C.TargetPosition),
      () => this.coverPosition(cover, 'target'),
      async value => {
        await this.setCover(cover, Number(value));
      },
    );
    this.bind(service.getCharacteristic(C.PositionState), () => {
      const current = this.coverPosition(cover, 'current');
      const target = this.coverPosition(cover, 'target');
      if (current === undefined || target === undefined || Math.abs(current - target) < 3) {
        return C.PositionState.STOPPED;
      }
      return target > current ? C.PositionState.INCREASING : C.PositionState.DECREASING;
    });
  }

  private setupAlarms(): void {
    const C = this.Characteristic;
    for (const alarm of this.classification.capabilities.filter(isAlarm)) {
      const active = (): boolean | undefined => {
        const value = this.values.get(alarm.code);
        return value === undefined ? undefined : alarm.activeValues.includes(value);
      };
      if (alarm.kind === 'contact') {
        const service = this.accessory.getService(this.Service.ContactSensor) ?? this.accessory.addService(this.Service.ContactSensor, this.name);
        this.bind(service.getCharacteristic(C.ContactSensorState), () => {
          const value = active();
          if (value === undefined) {
            return undefined;
          }
          return value ? C.ContactSensorState.CONTACT_NOT_DETECTED : C.ContactSensorState.CONTACT_DETECTED;
        });
      } else if (alarm.kind === 'motion') {
        const service = this.accessory.getService(this.Service.MotionSensor) ?? this.accessory.addService(this.Service.MotionSensor, this.name);
        this.bind(service.getCharacteristic(C.MotionDetected), active);
      } else if (alarm.kind === 'leak') {
        const service = this.accessory.getService(this.Service.LeakSensor) ?? this.accessory.addService(this.Service.LeakSensor, this.name);
        this.bind(service.getCharacteristic(C.LeakDetected), () => {
          const value = active();
          if (value === undefined) {
            return undefined;
          }
          return value ? C.LeakDetected.LEAK_DETECTED : C.LeakDetected.LEAK_NOT_DETECTED;
        });
      } else {
        const service = this.accessory.getService(this.Service.SmokeSensor) ?? this.accessory.addService(this.Service.SmokeSensor, this.name);
        this.bind(service.getCharacteristic(C.SmokeDetected), () => {
          const value = active();
          if (value === undefined) {
            return undefined;
          }
          return value ? C.SmokeDetected.SMOKE_DETECTED : C.SmokeDetected.SMOKE_NOT_DETECTED;
        });
      }
    }
  }

  private setupTemperature(): void {
    const temperature = this.find('temperature');
    if (!temperature) {
      return;
    }
    const service = this.accessory.getService(this.Service.TemperatureSensor) ?? this.accessory.addService(this.Service.TemperatureSensor, this.name);
    const characteristic = service.getCharacteristic(this.Characteristic.CurrentTemperature);
    characteristic.setProps({ minValue: temperature.min, maxValue: temperature.max });
    this.bind(characteristic, () => this.number(temperature.code, temperature.divisor));
  }

  private setupHumidity(): void {
    const humidity = this.find('humidity');
    if (!humidity) {
      return;
    }
    const service = this.accessory.getService(this.Service.HumiditySensor) ?? this.accessory.addService(this.Service.HumiditySensor, this.name);
    this.bind(service.getCharacteristic(this.Characteristic.CurrentRelativeHumidity), () => this.number(humidity.code, humidity.divisor));
  }

  private setupBattery(): void {
    const level = this.find('battery-level');
    const state = this.find('battery-state');
    if (!level && !state) {
      return;
    }
    const C = this.Characteristic;
    const service = this.accessory.getService(this.Service.Battery) ?? this.accessory.addService(this.Service.Battery, `${this.name} Battery`);
    service.setCharacteristic(C.ChargingState, C.ChargingState.NOT_CHARGEABLE);

    const percent = (): number | undefined => {
      if (level) {
        const value = this.number(level.code, level.divisor);
        return value === undefined ? undefined : Math.min(100, Math.max(0, Math.round(value)));
      }
      const text = state ? this.text(state.code) : undefined;
      return text === undefined ? undefined : BATTERY_LEVEL_BY_STATE[text];
    };

    this.bind(service.getCharacteristic(C.BatteryLevel), percent);
    this.bind(service.getCharacteristic(C.StatusLowBattery), () => {
      if (state) {
        const text = this.text(state.code);
        if (text === undefined) {
          return undefined;
        }
        return state.lowValues.includes(text) ? C.StatusLowBattery.BATTERY_LEVEL_LOW : C.StatusLowBattery.BATTERY_LEVEL_NORMAL;
      }
      const value = percent();
      if (value === undefined) {
        return undefined;
      }
      return value < LOW_BATTERY_PERCENT ? C.StatusLowBattery.BATTERY_LEVEL_LOW : C.StatusLowBattery.BATTERY_LEVEL_NORMAL;
    });
  }
}
