import type { API, Characteristic, CharacteristicValue, PlatformAccessory, Service } from 'homebridge';
import type { AirSensor, ExtraPlan, FanSpeed, Scaled } from '../engine/extra.js';
import { renamedLabel } from '../naming.js';
import { toCelsius, toFahrenheit } from '../temperature.js';
import { pruneServices, serviceKey } from './service-prune.js';
import type { Log, TuyaApi } from '../tuya/api.js';
import { sendCommands } from '../tuya/devices.js';
import type { DeviceState } from '../tuya/devices.js';
import type { DeviceStatus, TuyaDevice } from '../tuya/types.js';

type Value = string | number | boolean;
type Read = () => CharacteristicValue | undefined;

const GARAGE_MOVE_MS = 60_000;
const CO2_ALERT_PPM = 1500;
const CO_ALERT_PPM = 50;
const PM25_LIMITS = [12, 35, 55, 150];

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Fans, thermostats, humidifiers, air purifiers, garage doors and air quality sensors. */
export class ExtraAccessory {
  /** Sends a command over the local connection. Resolves to false if the cloud has to be used. Set by the platform. */
  public localCommand: ((code: string, value: Value) => Promise<boolean>) | undefined;
  private readonly values = new Map<string, Value>();
  private readonly updaters: (() => void)[] = [];
  private readonly Service: typeof Service;
  private readonly Characteristic: typeof Characteristic;
  private readonly deviceId: string;
  private name: string;
  private online: boolean;
  /** Values that a command from the Home app is switching to right now. */
  private readonly own = new Map<string, Value>();
  private garageTimer: NodeJS.Timeout | undefined;
  private garageTarget: number | undefined;
  private garageSince = 0;
  private assumedOpen = false;

  constructor(
    private readonly api: API,
    private readonly cloud: TuyaApi,
    private readonly log: Log,
    private readonly accessory: PlatformAccessory,
    device: TuyaDevice,
    private readonly plan: ExtraPlan,
  ) {
    this.Service = api.hap.Service;
    this.Characteristic = api.hap.Characteristic;
    this.deviceId = device.id;
    this.name = device.name;
    this.online = device.online;
    this.apply(device.status);
    this.setupInformation(device);
    this.setupMain();
    this.setupSensors();
    this.pruneStale();
  }

  update(state: DeviceState): void {
    const power = this.plan.power;
    const before = power ? this.flag(power) : undefined;
    this.online = state.online;
    this.apply(state.status);
    const after = power ? this.flag(power) : undefined;
    if (power && before !== undefined && after !== undefined && before !== after && this.own.get(power) !== after) {
      this.log.info('%s: turned %s (changed outside HomeKit)', this.name, after ? 'on' : 'off');
    }
    this.pushAll();
  }

  private pushAll(): void {
    for (const push of this.updaters) {
      push();
    }
  }

  /** The device is no longer in the Tuya account. */
  dispose(): void {
    if (this.garageTimer) {
      clearTimeout(this.garageTimer);
    }
  }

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

  private apply(status: DeviceStatus[]): void {
    for (const item of status) {
      this.values.set(item.code, item.value);
    }
  }

  private failure(): Error {
    return new this.api.hap.HapStatusError(this.api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }

  private flag(code: string): boolean | undefined {
    const value = this.values.get(code);
    return typeof value === 'boolean' ? value : undefined;
  }

  private text(code: string): string | undefined {
    const value = this.values.get(code);
    return typeof value === 'string' ? value : undefined;
  }

  private real(range: Scaled): number | undefined {
    const value = this.values.get(range.code);
    return typeof value === 'number' ? value / range.divisor : undefined;
  }

  /** A temperature of the device in Celsius. */
  private celsius(range: Scaled): number | undefined {
    const value = this.real(range);
    return value !== undefined && range.fahrenheit ? toCelsius(value) : value;
  }

  private raw(range: Scaled, value: number): number {
    return Math.round(Math.min(range.max, Math.max(range.min, value)) * range.divisor);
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

  /** A garage door is never switched locally: if the command arrives but is not confirmed, the same command through the cloud would reverse the door. */
  private async sendLocally(code: string, value: Value): Promise<boolean> {
    if (!this.localCommand || this.plan.kind === 'garage') {
      return false;
    }
    try {
      return await this.localCommand(code, value);
    } catch (error) {
      this.log.debug('%s: local command failed: %s', this.name, message(error));
      return false;
    }
  }

  private async command(code: string, value: Value): Promise<void> {
    this.own.set(code, value);
    try {
      await this.deliver(code, value);
    } finally {
      this.own.delete(code);
    }
  }

  private async deliver(code: string, value: Value): Promise<void> {
    const local = await this.sendLocally(code, value);
    if (!local) {
      if (!this.online) {
        this.log.warn('%s: cannot send %s, device is offline.', this.name, code);
        throw this.failure();
      }
      try {
        await sendCommands(this.cloud, this.deviceId, [{ code, value }]);
      } catch (error) {
        this.log.warn('%s: command %s failed: %s', this.name, code, message(error));
        throw this.failure();
      }
    }
    this.values.set(code, value);
    const source = local ? 'HomeKit, local' : 'HomeKit';
    if (typeof value === 'boolean' && code === this.plan.power) {
      this.log.info('%s: turned %s (%s)', this.name, value ? 'on' : 'off', source);
    } else {
      this.log.info('%s: set %s to %s (%s)', this.name, code, String(value), source);
    }
  }

  private setupInformation(device: TuyaDevice): void {
    const info = this.accessory.getService(this.Service.AccessoryInformation) ?? this.accessory.addService(this.Service.AccessoryInformation);
    info.setCharacteristic(this.Characteristic.Manufacturer, 'Tuya');
    info.setCharacteristic(this.Characteristic.Model, device.productName || device.category || 'Device');
    info.setCharacteristic(this.Characteristic.SerialNumber, device.id);
  }

  /** Removes cached services that no longer match the current experimental device plan. Devices that were shown as a plain switch before keep no switch service. */
  private pruneStale(): void {
    const S = this.Service;
    const keep = new Set<string>([serviceKey(S.AccessoryInformation.UUID)]);
    const mainServices: Partial<Record<ExtraPlan['kind'], { UUID: string }>> = {
      fan: S.Fanv2,
      thermostat: S.Thermostat,
      humidifier: S.HumidifierDehumidifier,
      purifier: S.AirPurifier,
      garage: S.GarageDoorOpener,
    };
    const sensorServices: Record<AirSensor['kind'], { UUID: string }> = {
      pm25: S.AirQualitySensor,
      co2: S.CarbonDioxideSensor,
      co: S.CarbonMonoxideSensor,
    };
    const main = mainServices[this.plan.kind];
    if (main) {
      keep.add(serviceKey(main.UUID));
    }
    for (const sensor of this.plan.sensors) {
      keep.add(serviceKey(sensorServices[sensor.kind].UUID, sensor.code));
    }
    pruneServices(this.accessory, keep);
  }

  private setupMain(): void {
    switch (this.plan.kind) {
      case 'fan':
        this.setupFan();
        break;
      case 'thermostat':
        this.setupThermostat();
        break;
      case 'humidifier':
        this.setupHumidifier();
        break;
      case 'purifier':
        this.setupPurifier();
        break;
      case 'garage':
        this.setupGarage();
        break;
      case 'air-quality':
        break;
    }
  }

  private bindActive(service: Service): void {
    const power = this.plan.power;
    if (!power) {
      return;
    }
    this.bind(
      service.getCharacteristic(this.Characteristic.Active),
      () => {
        const on = this.flag(power);
        if (on === undefined) {
          return undefined;
        }
        return on ? 1 : 0;
      },
      async value => {
        await this.command(power, Number(value) === 1);
      },
    );
  }

  private speedPercent(speed: FanSpeed): number | undefined {
    if (speed.percent) {
      const real = this.real(speed.percent);
      if (real === undefined) {
        return undefined;
      }
      const span = speed.percent.max - speed.percent.min;
      return span <= 0 ? 100 : Math.round(Math.min(1, Math.max(0, (real - speed.percent.min) / span)) * 100);
    }
    const value = this.text(speed.code);
    const index = value === undefined ? -1 : speed.steps.indexOf(value);
    return index < 0 ? undefined : Math.round(((index + 1) / speed.steps.length) * 100);
  }

  private async setSpeed(speed: FanSpeed, percent: number): Promise<void> {
    if (percent <= 0) {
      return;
    }
    if (speed.percent) {
      const { min, max } = speed.percent;
      await this.command(speed.code, this.raw(speed.percent, min + (percent / 100) * (max - min)));
      return;
    }
    const index = Math.min(speed.steps.length - 1, Math.max(0, Math.round((percent / 100) * speed.steps.length) - 1));
    const step = speed.steps[index];
    if (step !== undefined) {
      await this.command(speed.code, step);
    }
  }

  private bindSpeed(service: Service): void {
    const speed = this.plan.speed;
    if (!speed) {
      return;
    }
    this.bind(
      service.getCharacteristic(this.Characteristic.RotationSpeed),
      () => this.speedPercent(speed),
      async value => {
        await this.setSpeed(speed, Number(value));
      },
    );
  }

  private setupFan(): void {
    const C = this.Characteristic;
    const service = this.accessory.getService(this.Service.Fanv2) ?? this.accessory.addService(this.Service.Fanv2, this.name);
    this.bindActive(service);
    this.bindSpeed(service);
    const swing = this.plan.swing;
    if (swing) {
      this.bind(
        service.getCharacteristic(C.SwingMode),
        () => {
          const on = this.flag(swing);
          if (on === undefined) {
            return undefined;
          }
          return on ? C.SwingMode.SWING_ENABLED : C.SwingMode.SWING_DISABLED;
        },
        async value => {
          await this.command(swing, Number(value) === C.SwingMode.SWING_ENABLED);
        },
      );
    }
  }

  private setupThermostat(): void {
    const C = this.Characteristic;
    const target = this.plan.target;
    if (!target) {
      return;
    }
    const power = this.plan.power;
    const mode = this.plan.mode;
    const service = this.accessory.getService(this.Service.Thermostat) ?? this.accessory.addService(this.Service.Thermostat, this.name);

    const isOn = (): boolean | undefined => (power ? this.flag(power) : true);
    const currentState = (): number | undefined => {
      const on = isOn();
      if (on === undefined) {
        return undefined;
      }
      if (!on) {
        return 0;
      }
      return mode && mode.cool !== undefined && this.text(mode.code) === mode.cool ? 2 : 1;
    };
    const targetState = (): number | undefined => {
      const on = isOn();
      if (on === undefined) {
        return undefined;
      }
      if (!on) {
        return 0;
      }
      const value = mode ? this.text(mode.code) : undefined;
      if (mode && value !== undefined && value === mode.cool) {
        return 2;
      }
      if (mode && value !== undefined && value === mode.auto && mode.auto !== mode.heat) {
        return 3;
      }
      return 1;
    };

    const valid = [0];
    if (!mode || mode.heat !== undefined || mode.cool === undefined) {
      valid.push(1);
    }
    if (mode?.cool !== undefined) {
      valid.push(2);
    }
    if (mode?.auto !== undefined && mode.auto !== mode.heat) {
      valid.push(3);
    }

    this.bind(service.getCharacteristic(C.CurrentHeatingCoolingState), currentState);
    const targetStateCharacteristic = service.getCharacteristic(C.TargetHeatingCoolingState);
    targetStateCharacteristic.setProps({ validValues: valid });
    this.bind(targetStateCharacteristic, targetState, async value => {
      const wanted = Number(value);
      if (wanted === 0) {
        if (power) {
          await this.command(power, false);
        }
        return;
      }
      if (power && this.flag(power) !== true) {
        await this.command(power, true);
      }
      if (mode) {
        const tuyaMode = wanted === 2 ? mode.cool : wanted === 3 ? mode.auto : mode.heat;
        if (tuyaMode !== undefined) {
          await this.command(mode.code, tuyaMode);
        }
      }
    });

    const current = this.plan.current;
    this.bind(service.getCharacteristic(C.CurrentTemperature), () => this.celsius(current ?? target));
    const targetTemperature = service.getCharacteristic(C.TargetTemperature);
    if (target.max > target.min) {
      targetTemperature.setProps(
        target.fahrenheit
          ? { minValue: toCelsius(target.min), maxValue: toCelsius(target.max), minStep: 0.1 }
          : { minValue: target.min, maxValue: target.max, minStep: target.step > 0 ? target.step : 1 },
      );
    }
    this.bind(
      targetTemperature,
      () => this.celsius(target),
      async value => {
        const wanted = Number(value);
        await this.command(target.code, this.raw(target, target.fahrenheit ? Math.round(toFahrenheit(wanted) / target.step) * target.step : wanted));
      },
    );
  }

  private setupHumidifier(): void {
    const C = this.Characteristic;
    const target = this.plan.target;
    if (!target) {
      return;
    }
    const dry = this.plan.dehumidifier;
    const power = this.plan.power;
    const service =
      this.accessory.getService(this.Service.HumidifierDehumidifier) ?? this.accessory.addService(this.Service.HumidifierDehumidifier, this.name);
    this.bindActive(service);
    this.bind(service.getCharacteristic(C.CurrentHumidifierDehumidifierState), () => {
      const on = power ? this.flag(power) : undefined;
      if (on === undefined) {
        return undefined;
      }
      if (!on) {
        return 0;
      }
      return dry ? 3 : 2;
    });
    const targetState = service.getCharacteristic(C.TargetHumidifierDehumidifierState);
    targetState.setProps({ validValues: [dry ? 2 : 1] });
    this.bind(
      targetState,
      () => (dry ? 2 : 1),
      async () => {
        await Promise.resolve();
      },
    );
    const current = this.plan.current;
    this.bind(service.getCharacteristic(C.CurrentRelativeHumidity), () => (current ? this.real(current) : this.real(target)));
    const threshold = service.getCharacteristic(dry ? C.RelativeHumidityDehumidifierThreshold : C.RelativeHumidityHumidifierThreshold);
    if (target.max > target.min) {
      threshold.setProps({ minValue: target.min, maxValue: target.max, minStep: target.step > 0 ? target.step : 1 });
    }
    this.bind(
      threshold,
      () => this.real(target),
      async value => {
        await this.command(target.code, this.raw(target, Number(value)));
      },
    );
  }

  private setupPurifier(): void {
    const C = this.Characteristic;
    const power = this.plan.power;
    const mode = this.plan.mode;
    const service = this.accessory.getService(this.Service.AirPurifier) ?? this.accessory.addService(this.Service.AirPurifier, this.name);
    this.bindActive(service);
    this.bind(service.getCharacteristic(C.CurrentAirPurifierState), () => {
      const on = power ? this.flag(power) : undefined;
      if (on === undefined) {
        return undefined;
      }
      return on ? 2 : 0;
    });
    const autoValue = mode?.auto;
    const manualValue = mode?.values.find(value => value !== autoValue);
    const targetState = service.getCharacteristic(C.TargetAirPurifierState);
    targetState.setProps({ validValues: autoValue !== undefined && manualValue !== undefined ? [0, 1] : [0] });
    this.bind(
      targetState,
      () => (mode && autoValue !== undefined && this.text(mode.code) === autoValue ? 1 : 0),
      async value => {
        if (!mode) {
          return;
        }
        const wanted = Number(value) === 1 ? autoValue : manualValue;
        if (wanted !== undefined) {
          await this.command(mode.code, wanted);
        }
      },
    );
    this.bindSpeed(service);
  }

  private isOpen(): boolean | undefined {
    return this.plan.door ? this.flag(this.plan.door) : this.assumedOpen;
  }

  private garageCurrent(): number | undefined {
    const open = this.isOpen();
    if (open === undefined) {
      return undefined;
    }
    if (this.garageTarget !== undefined) {
      const arrived = (this.garageTarget === 0) === open;
      if (arrived || Date.now() - this.garageSince > GARAGE_MOVE_MS) {
        this.garageTarget = undefined;
      } else {
        return this.garageTarget === 0 ? 2 : 3;
      }
    }
    return open ? 0 : 1;
  }

  private setupGarage(): void {
    const C = this.Characteristic;
    const trigger = this.plan.power;
    if (!trigger) {
      return;
    }
    const service = this.accessory.getService(this.Service.GarageDoorOpener) ?? this.accessory.addService(this.Service.GarageDoorOpener, this.name);
    this.bind(service.getCharacteristic(C.CurrentDoorState), () => this.garageCurrent());
    this.bind(
      service.getCharacteristic(C.TargetDoorState),
      () => {
        if (this.garageTarget !== undefined) {
          return this.garageTarget;
        }
        const open = this.isOpen();
        if (open === undefined) {
          return undefined;
        }
        return open ? 0 : 1;
      },
      async value => {
        const wanted = Number(value);
        const open = this.isOpen();
        if (open !== undefined && (wanted === 0) === open) {
          return;
        }
        await this.command(trigger, true);
        this.garageTarget = wanted;
        this.garageSince = Date.now();
        if (!this.plan.door) {
          this.assumedOpen = wanted === 0;
        }
        // A door that does not arrive sends nothing. Without this, the Home app would show "opening" until the next status update.
        if (this.garageTimer) {
          clearTimeout(this.garageTimer);
        }
        this.garageTimer = setTimeout(() => {
          this.pushAll();
        }, GARAGE_MOVE_MS + 1);
        this.garageTimer.unref();
      },
    );
    this.bind(service.getCharacteristic(C.ObstructionDetected), () => false);
  }

  private setupSensors(): void {
    for (const sensor of this.plan.sensors) {
      this.setupSensor(sensor);
    }
  }

  private reading(sensor: AirSensor): number | undefined {
    const value = this.values.get(sensor.code);
    return typeof value === 'number' ? value / sensor.divisor : undefined;
  }

  private setupSensor(sensor: AirSensor): void {
    const C = this.Characteristic;
    const S = this.Service;
    const read = (): number | undefined => this.reading(sensor);
    if (sensor.kind === 'pm25') {
      const service = this.accessory.getServiceById(S.AirQualitySensor, sensor.code) ?? this.accessory.addService(S.AirQualitySensor, `${this.name} PM2.5`, sensor.code);
      this.bind(service.getCharacteristic(C.PM2_5Density), () => {
        const value = read();
        return value === undefined ? undefined : Math.min(1000, Math.max(0, value));
      });
      this.bind(service.getCharacteristic(C.AirQuality), () => {
        const value = read();
        if (value === undefined) {
          return C.AirQuality.UNKNOWN;
        }
        const index = PM25_LIMITS.findIndex(limit => value <= limit);
        return index < 0 ? C.AirQuality.POOR : index + 1;
      });
    } else if (sensor.kind === 'co2') {
      const service = this.accessory.getServiceById(S.CarbonDioxideSensor, sensor.code) ?? this.accessory.addService(S.CarbonDioxideSensor, `${this.name} CO2`, sensor.code);
      this.bind(service.getCharacteristic(C.CarbonDioxideDetected), () => {
        const value = read();
        if (value === undefined) {
          return undefined;
        }
        return value >= CO2_ALERT_PPM ? C.CarbonDioxideDetected.CO2_LEVELS_ABNORMAL : C.CarbonDioxideDetected.CO2_LEVELS_NORMAL;
      });
      this.bind(service.getCharacteristic(C.CarbonDioxideLevel), () => {
        const value = read();
        return value === undefined ? undefined : Math.min(100000, Math.max(0, value));
      });
    } else {
      const service = this.accessory.getServiceById(S.CarbonMonoxideSensor, sensor.code) ?? this.accessory.addService(S.CarbonMonoxideSensor, `${this.name} CO`, sensor.code);
      this.bind(service.getCharacteristic(C.CarbonMonoxideDetected), () => {
        const value = read();
        if (value === undefined) {
          return undefined;
        }
        return value >= CO_ALERT_PPM ? C.CarbonMonoxideDetected.CO_LEVELS_ABNORMAL : C.CarbonMonoxideDetected.CO_LEVELS_NORMAL;
      });
      this.bind(service.getCharacteristic(C.CarbonMonoxideLevel), () => {
        const value = read();
        return value === undefined ? undefined : Math.min(100, Math.max(0, value));
      });
    }
  }
}
