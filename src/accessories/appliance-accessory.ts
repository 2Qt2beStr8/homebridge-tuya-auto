import type { API, PlatformAccessory, Service } from 'homebridge';
import { ApplianceWatch, finishMinutes, readMemory } from '../appliance.js';
import type { ApplianceEvent } from '../appliance.js';
import type { Classification } from '../engine/classify.js';
import type { Log } from '../tuya/api.js';
import type { DeviceState } from '../tuya/devices.js';
import type { TuyaDevice } from '../tuya/types.js';

/** The "finished" sensor stays on for this long, or until the appliance starts again. */
export const FINISHED_MS = 600_000;
const MEMORY_KEY = 'appliance';

export interface ApplianceSetting {
  applianceWatts?: number;
  applianceMinutes?: number;
}

const LABELS = { running: 'running', finished: 'finished' } as const;
type Sensor = keyof typeof LABELS;

/** Two sensors for the appliance behind an outlet: it is running, and it has finished. They are separate from the outlet, which may be in Matter. */
export class ApplianceAccessory {
  private readonly watch: ApplianceWatch;
  private readonly switches: string[];
  private readonly power: { code: string; divisor: number };
  private online: boolean;
  private finished = false;
  private finishedTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly api: API,
    private readonly log: Log,
    private readonly accessory: PlatformAccessory,
    device: TuyaDevice,
    classification: Classification,
    power: { code: string; divisor: number },
    setting: ApplianceSetting,
  ) {
    const { Service: S, Characteristic: C } = api.hap;
    this.power = power;
    this.online = device.online;
    this.switches = classification.capabilities.filter(item => item.kind === 'switch').map(item => item.code);
    const watts = setting.applianceWatts;
    const fixed = typeof watts === 'number' && Number.isFinite(watts) && watts > 0 ? watts : undefined;
    const memory = readMemory(accessory.context[MEMORY_KEY]);
    accessory.context[MEMORY_KEY] = memory;
    this.watch = new ApplianceWatch({ watts: fixed, finishMs: finishMinutes(setting.applianceMinutes) * 60_000 }, memory, event => {
      this.handle(event);
    });

    const info = accessory.getService(S.AccessoryInformation) ?? accessory.addService(S.AccessoryInformation);
    info
      .setCharacteristic(C.Manufacturer, 'Tuya')
      .setCharacteristic(C.Model, 'Appliance monitor')
      .setCharacteristic(C.SerialNumber, `${device.id}-appliance`);
    this.setup('running', () => this.watch.running);
    this.setup('finished', () => this.finished);
    this.update({ online: device.online, status: device.status });
  }

  /** The limit in watts that is used now. */
  get limit(): number {
    return this.watch.limit;
  }

  update(state: DeviceState): void {
    this.online = state.online;
    const value = (code: string): unknown => state.status.find(item => item.code === code)?.value;
    const raw = value(this.power.code);
    const off = this.switches.length > 0 && this.switches.every(code => value(code) === false);
    // An outlet that is off may keep its last power reading, so the switch decides.
    const watts = off ? 0 : typeof raw === 'number' ? raw / this.power.divisor : undefined;
    this.watch.update(state.online ? watts : undefined, off);
    this.push();
  }

  rename(name: string): void {
    if (this.accessory.displayName === name) {
      return;
    }
    this.accessory.displayName = name;
    for (const sensor of Object.keys(LABELS) as Sensor[]) {
      const service = this.accessory.getServiceById(this.api.hap.Service.OccupancySensor, sensor);
      if (service) {
        this.label(service, sensor);
      }
    }
    this.api.updatePlatformAccessories([this.accessory]);
  }

  dispose(): void {
    this.watch.stop();
    if (this.finishedTimer) {
      clearTimeout(this.finishedTimer);
      this.finishedTimer = undefined;
    }
  }

  private setup(sensor: Sensor, read: () => boolean): void {
    const { Service: S, Characteristic: C } = this.api.hap;
    let service = this.accessory.getServiceById(S.OccupancySensor, sensor);
    if (!service) {
      service = this.accessory.addService(S.OccupancySensor, `${this.accessory.displayName} ${LABELS[sensor]}`, sensor);
      this.label(service, sensor);
    }
    service.getCharacteristic(C.OccupancyDetected).onGet(() => this.detected(read()));
    service.getCharacteristic(C.StatusActive).onGet(() => this.online);
  }

  private label(service: Service, sensor: Sensor): void {
    const C = this.api.hap.Characteristic;
    const label = `${this.accessory.displayName} ${LABELS[sensor]}`;
    service.displayName = label;
    service.updateCharacteristic(C.Name, label);
    service.addOptionalCharacteristic(C.ConfiguredName);
    service.updateCharacteristic(C.ConfiguredName, label);
  }

  private detected(on: boolean): number {
    const { OCCUPANCY_DETECTED, OCCUPANCY_NOT_DETECTED } = this.api.hap.Characteristic.OccupancyDetected;
    return on ? OCCUPANCY_DETECTED : OCCUPANCY_NOT_DETECTED;
  }

  private push(): void {
    const { Service: S, Characteristic: C } = this.api.hap;
    for (const [sensor, on] of [['running', this.watch.running], ['finished', this.finished]] as const) {
      const service = this.accessory.getServiceById(S.OccupancySensor, sensor);
      service?.updateCharacteristic(C.OccupancyDetected, this.detected(on));
      service?.updateCharacteristic(C.StatusActive, this.online);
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

  private handle(event: ApplianceEvent): void {
    const name = this.accessory.displayName;
    if (event === 'silent') {
      this.log.warn('%s: the outlet is on but reports 0 W. Very small loads are often reported as 0 W, and then the plugin cannot tell whether the appliance is running.', name);
      return;
    }
    if (event === 'learned') {
      this.log.debug('%s: the appliance counts as running from %s W', name, this.limit.toFixed(1));
    } else {
      this.setFinished(event === 'finished');
      this.log.info(event === 'started' ? '%s: the appliance is running (more than %s W)' : '%s: the appliance has finished (less than %s W)', name, this.limit.toFixed(1));
    }
    this.push();
    this.api.updatePlatformAccessories([this.accessory]);
  }
}
