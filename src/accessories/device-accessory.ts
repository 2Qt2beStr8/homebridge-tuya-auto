import type { API, Characteristic, CharacteristicValue, PlatformAccessory, Service } from 'homebridge';
import { convert, isAlarm } from '../engine/classify.js';
import type { Capability, Classification, LightColor } from '../engine/classify.js';
import { renamedLabel } from '../naming.js';
import { parseHsv, type Hsv } from '../light-color.js';
import { batteryLevelFromState, normalizeBatteryLevel } from '../battery.js';
import { rangeFraction, rangeRawValue } from '../range.js';
import { toCelsius } from '../temperature.js';
import { pruneServices, serviceKey } from './service-prune.js';
import type { AccessoryContext, Of, Read, Value } from './accessory-context.js';
import { ValveController } from './valve-controller.js';
import type { Log, TuyaApi } from '../tuya/api.js';
import { sendCommands } from '../tuya/devices.js';
import type { DeviceState } from '../tuya/devices.js';
import type { DeviceStatus, SchemaEntry, TuyaDevice } from '../tuya/types.js';
import type { Delivery } from '../valve-shutdown.js';

type LightCapability = Of<'light'>;
type CoverCapability = Of<'cover'>;
const LOW_BATTERY_PERCENT = 20;
const MIRED_MIN = 140;
const MIRED_MAX = 500;
const COLOR_DEBOUNCE_MS = 150;
const COVER_POSITION_KEY = 'coverPosition';
const EVE = {
  volts: 'E863F10A-079E-48FF-8F27-9C2605A29F52',
  amperes: 'E863F126-079E-48FF-8F27-9C2605A29F52',
  watts: 'E863F10D-079E-48FF-8F27-9C2605A29F52',
} as const;

export class DeviceAccessory implements AccessoryContext {
  /** Sends a command over the local connection. Resolves to false if the cloud has to be used. Set by the platform. */
  public localCommand: ((code: string, value: Value) => Promise<boolean>) | undefined;
  readonly values = new Map<string, Value>();
  readonly updaters: (() => void)[] = [];
  readonly Service: typeof Service;
  readonly Characteristic: typeof Characteristic;
  readonly deviceId: string;
  readonly schema: SchemaEntry[];
  private readonly valves: ValveController;
  name: string;
  online: boolean;
  /** Values that a command from the Home app is switching to right now. A change to such a value does not come from outside. */
  private readonly own = new Map<string, Value>();
  private pendingColor: { h?: number; s?: number } = {};
  private colorTimer: NodeJS.Timeout | undefined;

  constructor(
    readonly api: API,
    readonly cloud: TuyaApi,
    readonly log: Log,
    readonly accessory: PlatformAccessory,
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
    this.valves = new ValveController(this);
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

  /** The device is no longer in the Tuya account: nothing is sent to it any more. */
  dispose(): void {
    this.valves.dispose();
    if (this.colorTimer) {
      clearTimeout(this.colorTimer);
    }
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
        if (!after && this.valves.hasOffOrder(code)) {
          this.log.info('%s: the device reports off. The shutdown order stays open until the device status confirms it.', this.label(code));
        } else if (this.own.get(code) !== after) {
          this.log.info('%s: turned %s (changed outside HomeKit)', this.label(code), after ? 'on' : 'off');
        }
      }
    }
  }

  label(code: string): string {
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

  flag(code: string): boolean | undefined {
    const value = this.values.get(code);
    return typeof value === 'boolean' ? value : undefined;
  }

  private find<K extends Capability['kind']>(kind: K): Of<K> | undefined {
    return this.classification.capabilities.find((c): c is Of<K> => c.kind === kind);
  }

  bind(characteristic: Characteristic, read: Read, write?: (value: CharacteristicValue) => Promise<void>): void {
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
  async command(code: string, value: Value, options: { force?: boolean; optimistic?: boolean; proceed?: () => boolean } = {}): Promise<Delivery> {
    this.own.set(code, value);
    try {
      return await this.deliver(code, value, options);
    } finally {
      this.own.delete(code);
    }
  }

  /** The plugin itself is about to switch this on or off, so the change is not logged as one from outside. Returns the function that ends this. */
  expect(code: string, value: boolean): () => void {
    this.own.set(code, value);
    return () => {
      if (this.own.get(code) === value) {
        this.own.delete(code);
      }
    };
  }

  private async deliver(code: string, value: Value, options: { force?: boolean; optimistic?: boolean; proceed?: () => boolean }): Promise<Delivery> {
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
        this.valves.setup(toggle, name);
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

  private colorValue(color: LightColor): { h: number; s: number; v: number } | undefined {
    return parseHsv(this.text(color.code));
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
      const fraction = rangeFraction(this.number(light.brightness.code, light.brightness.divisor), light.brightness);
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
      await this.command(light.brightness.code, rangeRawValue(light.brightness, fraction));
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
          const fraction = rangeFraction(this.number(colorTemp.code, colorTemp.divisor), colorTemp);
          return fraction === undefined ? undefined : Math.round(MIRED_MAX - fraction * (MIRED_MAX - MIRED_MIN));
        },
        async value => {
          const fraction = (MIRED_MAX - Number(value)) / (MIRED_MAX - MIRED_MIN);
          await this.command(colorTemp.code, rangeRawValue(colorTemp, fraction));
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

  /** Where the last command moves a cover that does not report its position. Undefined after a stop. */
  private lastCoverCommand(cover: CoverCapability): number | undefined {
    const last = cover.command && this.values.get(cover.command.code);
    if (last === undefined || (last !== cover.command?.open && last !== cover.command?.close)) {
      return undefined;
    }
    return last === cover.command.open ? 100 : 0;
  }

  /** Keeps the position of a cover that does not report it, for the time after a stop and after a restart. True if it changed. */
  private rememberCover(cover: CoverCapability): boolean {
    const position = cover.target || cover.current ? undefined : this.lastCoverCommand(cover);
    if (position === undefined || this.accessory.context[COVER_POSITION_KEY] === position) {
      return false;
    }
    this.accessory.context[COVER_POSITION_KEY] = position;
    return true;
  }

  private coverPosition(cover: CoverCapability, which: 'current' | 'target'): number | undefined {
    const range = which === 'current' ? (cover.current ?? cover.target) : (cover.target ?? cover.current);
    if (!range) {
      const stored: unknown = this.accessory.context[COVER_POSITION_KEY];
      return typeof stored === 'number' ? stored : 100;
    }
    const fraction = rangeFraction(this.number(range.code, range.divisor), range);
    return fraction === undefined ? undefined : Math.round((1 - fraction) * 100);
  }

  private async setCover(cover: CoverCapability, position: number): Promise<void> {
    if (cover.target) {
      await this.command(cover.target.code, rangeRawValue(cover.target, 1 - position / 100));
      return;
    }
    if (cover.command) {
      const open = position >= 50;
      await this.command(cover.command.code, open ? cover.command.open : cover.command.close);
      for (const push of this.updaters) {
        push();
      }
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
    this.rememberCover(cover);
    this.updaters.push(() => {
      if (this.rememberCover(cover)) {
        this.api.updatePlatformAccessories([this.accessory]);
      }
    });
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
    this.bind(characteristic, () => {
      const value = this.number(temperature.code, temperature.divisor);
      return value !== undefined && temperature.fahrenheit ? toCelsius(value) : value;
    });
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
        return normalizeBatteryLevel(value);
      }
      const text = state ? this.text(state.code) : undefined;
      return batteryLevelFromState(text);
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
