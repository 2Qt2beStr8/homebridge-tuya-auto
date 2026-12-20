import type { API, Characteristic, CharacteristicValue, PlatformAccessory, Service } from 'homebridge';
import { convert, isAlarm } from '../engine/classify.js';
import type { Capability, Classification, LightColor, Range } from '../engine/classify.js';
import { renamedLabel } from '../naming.js';
import type { Log, TuyaApi } from '../tuya/api.js';
import { sendCommands } from '../tuya/devices.js';
import type { DeviceState } from '../tuya/devices.js';
import type { DeviceStatus, TuyaDevice } from '../tuya/types.js';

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

export class DeviceAccessory {
  private readonly values = new Map<string, Value>();
  private readonly updaters: (() => void)[] = [];
  private readonly Service: typeof Service;
  private readonly Characteristic: typeof Characteristic;
  private readonly deviceId: string;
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
  ) {
    this.Service = api.hap.Service;
    this.Characteristic = api.hap.Characteristic;
    this.deviceId = device.id;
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

  private async command(code: string, value: Value): Promise<void> {
    if (!this.online) {
      this.log.warn('%s: cannot send %s, device is offline.', this.name, code);
      throw this.failure();
    }
    try {
      await sendCommands(this.cloud, this.deviceId, [{ code, value }]);
    } catch (error) {
      this.log.warn('%s: command %s failed: %s', this.name, code, error instanceof Error ? error.message : String(error));
      throw this.failure();
    }
    this.values.set(code, value);
    if (typeof value === 'boolean') {
      this.log.info('%s: turned %s (HomeKit)', this.label(code), value ? 'on' : 'off');
    } else {
      this.log.info('%s: set %s to %s (HomeKit)', this.name, code, String(value));
    }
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
