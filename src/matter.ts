import { convert } from './engine/classify.js';
import type { Capability, Classification } from './engine/classify.js';
import { effectiveReading, isSwitchedOff } from './readings.js';
import type { ReadingKind } from './readings.js';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js';
import type { Log, TuyaApi } from './tuya/api.js';
import { sendCommands } from './tuya/devices.js';
import type { DeviceState } from './tuya/devices.js';
import type { DeviceStatus, TuyaDevice } from './tuya/types.js';

type Value = string | number | boolean;
type Of<K extends Capability['kind']> = Extract<Capability, { kind: K }>;
type Attributes = Record<string, unknown>;
interface Scaled {
  code: string;
  divisor: number;
}

export interface MatterApi {
  readonly deviceTypes: Record<string, unknown>;
  registerPlatformAccessories(pluginIdentifier: string, platformName: string, accessories: object[]): Promise<void>;
  unregisterPlatformAccessories(pluginIdentifier: string, platformName: string, accessories: object[]): Promise<void>;
  updateAccessoryState(uuid: string, cluster: string, attributes: Attributes, partId?: string): Promise<void>;
}

// Matter electrical measurements use milli-units: mW, mV, mA.
const milli = (value: number): number => Math.round(value * 1000);

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class MatterOutlet {
  private readonly values = new Map<string, Value>();
  private readonly toggles: Of<'switch'>[];
  private online: boolean;

  constructor(
    private readonly matter: MatterApi,
    private readonly cloud: TuyaApi,
    private readonly log: Log,
    private readonly device: TuyaDevice,
    private readonly classification: Classification,
    private readonly uuidFor: (seed: string) => string,
  ) {
    this.online = device.online;
    this.apply(device.status);
    this.toggles = classification.capabilities.filter((c): c is Of<'switch'> => c.kind === 'switch');
  }

  get id(): string {
    return this.device.id;
  }

  get uuids(): string[] {
    return this.toggles.map(toggle => this.uuidOf(toggle.code));
  }

  private uuidOf(code: string): string {
    return this.uuidFor(`matter:${this.device.id}:${code}`);
  }

  private apply(status: DeviceStatus[]): void {
    for (const item of status) {
      this.values.set(item.code, item.value);
    }
  }

  private find<K extends Capability['kind']>(kind: K): Of<K> | undefined {
    return this.classification.capabilities.find((c): c is Of<K> => c.kind === kind);
  }

  private flag(code: string): boolean | undefined {
    const value = this.values.get(code);
    return typeof value === 'boolean' ? value : undefined;
  }

  private number(scaled: Scaled): number | undefined {
    const value = this.values.get(scaled.code);
    return typeof value === 'number' ? convert(value, scaled.divisor) : undefined;
  }

  private reading(kind: ReadingKind, scaled: Scaled | undefined): number | undefined {
    if (!scaled) {
      return undefined;
    }
    const off = isSwitchedOff(this.toggles.map(toggle => this.flag(toggle.code)));
    return effectiveReading(kind, this.number(scaled), off);
  }

  private label(index: number): string {
    return this.toggles.length > 1 ? `${this.device.name} ${index + 1}` : this.device.name;
  }

  /** Matter attributes in milli-units. Unknown values are null at registration (feature stays enabled) and left out of updates. */
  private measurements(initial: boolean): Attributes {
    const result: Attributes = {};
    const entries: [string, ReadingKind, Scaled | undefined][] = [
      ['activePower', 'power', this.find('power')],
      ['voltage', 'voltage', this.find('voltage')],
      ['activeCurrent', 'current', this.find('current')],
    ];
    for (const [attribute, kind, scaled] of entries) {
      if (!scaled) {
        continue;
      }
      const value = this.reading(kind, scaled);
      if (value !== undefined) {
        result[attribute] = milli(value);
      } else if (initial) {
        result[attribute] = null;
      }
    }
    return result;
  }

  private logMeasurements(): void {
    const watts = this.reading('power', this.find('power'));
    const volts = this.reading('voltage', this.find('voltage'));
    const amperes = this.reading('current', this.find('current'));
    const parts: string[] = [];
    if (watts !== undefined) {
      parts.push(`${watts.toFixed(1)} W`);
    }
    if (volts !== undefined) {
      parts.push(`${volts.toFixed(1)} V`);
    }
    if (amperes !== undefined) {
      parts.push(`${amperes.toFixed(3)} A`);
    }
    this.log.debug('%s (Matter): %s', this.device.name, parts.length > 0 ? parts.join(', ') : 'no measurement values from Tuya yet');
  }

  accessories(): object[] {
    return this.toggles.map((toggle, index) => {
      const clusters: Record<string, Attributes> = { onOff: { onOff: this.flag(toggle.code) ?? false } };
      const measurements = index === 0 ? this.measurements(true) : {};
      if (Object.keys(measurements).length > 0) {
        clusters['electricalPowerMeasurement'] = measurements;
      }
      return {
        UUID: this.uuidOf(toggle.code),
        displayName: this.label(index),
        deviceType: this.matter.deviceTypes['OnOffOutlet'],
        manufacturer: 'Tuya',
        model: this.device.productName || this.device.category || 'Outlet',
        serialNumber: this.toggles.length > 1 ? `${this.device.id}-${index + 1}` : this.device.id,
        clusters,
        handlers: {
          onOff: {
            on: async (): Promise<void> => {
              await this.switchTo(toggle.code, true, index);
            },
            off: async (): Promise<void> => {
              await this.switchTo(toggle.code, false, index);
            },
          },
        },
        context: { deviceId: this.device.id, code: toggle.code },
      };
    });
  }

  private async switchTo(code: string, value: boolean, index: number): Promise<void> {
    if (!this.online) {
      this.log.warn('%s: cannot switch, device is offline.', this.label(index));
      throw new Error('Device is offline');
    }
    try {
      await sendCommands(this.cloud, this.device.id, [{ code, value }]);
    } catch (error) {
      this.log.warn('%s: command failed: %s', this.label(index), describe(error));
      throw new Error('Command failed');
    }
    this.values.set(code, value);
    this.log.info('%s: turned %s (Matter)', this.label(index), value ? 'on' : 'off');
    await this.publishMeasurements();
  }

  private async push(uuid: string, cluster: string, attributes: Attributes): Promise<void> {
    try {
      await this.matter.updateAccessoryState(uuid, cluster, attributes);
    } catch (error) {
      this.log.debug('%s: Matter update failed: %s', this.device.name, describe(error));
    }
  }

  private async publishMeasurements(): Promise<void> {
    const first = this.toggles[0];
    if (!first || !this.online) {
      return;
    }
    const measurements = this.measurements(false);
    if (Object.keys(measurements).length > 0) {
      await this.push(this.uuidOf(first.code), 'electricalPowerMeasurement', measurements);
    }
    this.logMeasurements();
  }

  async publish(): Promise<void> {
    this.logMeasurements();
    if (!this.online) {
      return;
    }
    for (const [index, toggle] of this.toggles.entries()) {
      const state = this.flag(toggle.code);
      if (state !== undefined) {
        await this.push(this.uuidOf(toggle.code), 'onOff', { onOff: state });
      }
      const measurements = index === 0 ? this.measurements(false) : {};
      if (Object.keys(measurements).length > 0) {
        await this.push(this.uuidOf(toggle.code), 'electricalPowerMeasurement', measurements);
      }
    }
  }

  async update(state: DeviceState): Promise<void> {
    const before = this.toggles.map(toggle => this.flag(toggle.code));
    this.online = state.online;
    this.apply(state.status);
    this.toggles.forEach((toggle, index) => {
      const after = this.flag(toggle.code);
      const previous = before[index];
      if (previous !== undefined && after !== undefined && previous !== after) {
        this.log.info('%s: turned %s (changed outside Matter)', this.label(index), after ? 'on' : 'off');
      }
    });
    await this.publish();
  }
}

export class MatterBridge {
  private readonly outlets = new Map<string, MatterOutlet>();
  private cached = new Set<string>();

  constructor(
    private readonly matter: MatterApi | undefined,
    private readonly enabled: boolean,
    private readonly uuidFor: (seed: string) => string,
  ) {}

  get available(): boolean {
    return this.matter !== undefined;
  }

  get routes(): boolean {
    return this.enabled && this.matter !== undefined;
  }

  remember(uuid: string): void {
    this.cached.add(uuid);
  }

  has(deviceId: string): boolean {
    return this.outlets.has(deviceId);
  }

  get(deviceId: string): MatterOutlet | undefined {
    return this.outlets.get(deviceId);
  }

  create(cloud: TuyaApi, log: Log, device: TuyaDevice, classification: Classification): MatterOutlet | undefined {
    if (!this.routes || !this.matter) {
      return undefined;
    }
    return new MatterOutlet(this.matter, cloud, log, device, classification, this.uuidFor);
  }

  async sync(batch: MatterOutlet[], currentIds: Set<string>, log: Log): Promise<string[]> {
    const matter = this.matter;
    if (!matter) {
      return [];
    }
    const removed: string[] = [];
    const gone: object[] = [];
    for (const outlet of batch) {
      this.outlets.set(outlet.id, outlet);
    }
    for (const [id, outlet] of [...this.outlets]) {
      if (!currentIds.has(id)) {
        removed.push(id);
        this.outlets.delete(id);
        gone.push(...outlet.uuids.map(UUID => ({ UUID })));
      }
    }
    const wanted = new Set([...this.outlets.values()].flatMap(outlet => outlet.uuids));
    for (const uuid of this.cached) {
      if (!wanted.has(uuid)) {
        gone.push({ UUID: uuid });
      }
    }
    this.cached = wanted;

    if (gone.length > 0) {
      await matter.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, gone);
      log.info('Removed %d Matter accessory(ies).', gone.length);
    }
    if (batch.length > 0) {
      await matter.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, batch.flatMap(outlet => outlet.accessories()));
      log.info('%d outlet(s) registered with Matter.', batch.length);
      for (const outlet of batch) {
        await outlet.publish();
      }
    }
    return removed;
  }
}
