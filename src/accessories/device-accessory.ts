import type { API, Characteristic, CharacteristicValue, PlatformAccessory, Service } from 'homebridge';
import { convert } from '../engine/classify.js';
import type { Capability, Classification } from '../engine/classify.js';
import type { Log, TuyaApi } from '../tuya/api.js';
import { sendCommands } from '../tuya/devices.js';
import type { DeviceState } from '../tuya/devices.js';
import type { DeviceStatus, TuyaDevice } from '../tuya/types.js';

type Value = string | number | boolean;
type Of<K extends Capability['kind']> = Extract<Capability, { kind: K }>;
type Read = () => CharacteristicValue | undefined;

const BATTERY_LEVEL_BY_STATE: Record<string, number> = { low: 10, middle: 50, high: 100 };
const LOW_BATTERY_PERCENT = 20;

export class DeviceAccessory {
  private readonly values = new Map<string, Value>();
  private readonly updaters: (() => void)[] = [];
  private readonly Service: typeof Service;
  private readonly Characteristic: typeof Characteristic;
  private readonly deviceId: string;
  private readonly name: string;
  private online: boolean;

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
    this.setupTemperature();
    this.setupHumidity();
    this.setupBattery();
  }

  update(state: DeviceState): void {
    const previous = this.switchStates();
    this.online = state.online;
    this.apply(state.status);
    this.logSwitchChanges(previous);
    for (const push of this.updaters) {
      push();
    }
  }

  private switchStates(): Map<string, boolean | undefined> {
    const result = new Map<string, boolean | undefined>();
    for (const capability of this.classification.capabilities) {
      if (capability.kind === 'switch') {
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
