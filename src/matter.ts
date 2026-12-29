import { convert } from './engine/classify.js';
import type { Capability, Classification } from './engine/classify.js';
import { effectiveReading, isNewReading, isSwitchedOff } from './readings.js';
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
  /** Not available in every Homebridge version. */
  updatePlatformAccessories?: (accessories: object[]) => Promise<void>;
}

// Matter electrical measurements use milli-units: mW, mV, mA.
const milli = (value: number): number => Math.round(value * 1000);

// Power and current can be old right after switching on. Voltage is present at the plug anyway.
const WAITING_KINDS: ReadingKind[] = ['power', 'current'];

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class MatterOutlet {
  private readonly values = new Map<string, Value>();
  private readonly toggles: Of<'switch'>[];
  /** Readings that wait for a new value from Tuya after switch-on, with the old stored value. */
  private readonly waiting = new Map<ReadingKind, unknown>();
  private lastLogged: string | undefined;
  /** Values that a command from Matter is switching to right now. A change to such a value is not "outside Matter". */
  private readonly own = new Map<string, boolean>();
  /** Set by the platform. True while the local connection delivers fresh values, so nothing has to wait. */
  public localActive: () => boolean = () => false;
  /** Sends a command over the local connection. Resolves to false if the cloud has to be used. Set by the platform. */
  public localCommand: ((code: string, value: Value) => Promise<boolean>) | undefined;
  private online: boolean;
  private name: string;

  constructor(
    private readonly matter: MatterApi,
    private readonly cloud: TuyaApi,
    private readonly log: Log,
    private readonly device: TuyaDevice,
    private readonly classification: Classification,
    private readonly uuidFor: (seed: string) => string,
  ) {
    this.online = device.online;
    this.name = device.name;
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

  private scaledFor(kind: ReadingKind): Scaled | undefined {
    if (kind === 'power') {
      return this.find('power');
    }
    if (kind === 'current') {
      return this.find('current');
    }
    return this.find('voltage');
  }

  private snapshot(): Map<ReadingKind, unknown> {
    const result = new Map<ReadingKind, unknown>();
    for (const kind of WAITING_KINDS) {
      const scaled = this.scaledFor(kind);
      if (scaled) {
        result.set(kind, this.values.get(scaled.code));
      }
    }
    return result;
  }

  /**
   * After switch-on, power and current stay unknown until Tuya delivers a value
   * that differs from the one stored at switch-on. The stored value is often the
   * 0 from the time the outlet was off. While off, power and current are 0.
   * With an active local connection nothing waits: the device is asked for fresh
   * values every few seconds, and the Home app does not always show a number
   * that follows an unknown value.
   */
  private updateWaiting(wasOn: boolean, old: Map<ReadingKind, unknown>): void {
    const states = this.toggles.map(toggle => this.flag(toggle.code));
    if (isSwitchedOff(states) || this.localActive()) {
      this.waiting.clear();
      return;
    }
    if (!wasOn) {
      for (const [kind, value] of old) {
        this.waiting.set(kind, value);
      }
    }
    for (const [kind, value] of [...this.waiting]) {
      const scaled = this.scaledFor(kind);
      if (!scaled || isNewReading(value, this.values.get(scaled.code))) {
        this.waiting.delete(kind);
      }
    }
  }

  private reading(kind: ReadingKind, scaled: Scaled | undefined): number | undefined {
    if (!scaled || this.waiting.has(kind)) {
      return undefined;
    }
    const off = isSwitchedOff(this.toggles.map(toggle => this.flag(toggle.code)));
    return effectiveReading(kind, this.number(scaled), off);
  }

  private label(index: number): string {
    return this.toggles.length > 1 ? `${this.name} ${index + 1}` : this.name;
  }

  /**
   * Matter attributes in milli-units. Unknown values are null at registration (feature stays enabled)
   * and left out of updates. Readings that wait for a new value after switch-on are always null.
   */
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
      if (this.waiting.has(kind)) {
        result[attribute] = null;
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
    const note = this.waiting.size > 0 ? ' (power and current wait for a new value from Tuya)' : '';
    const text = `${parts.length > 0 ? parts.join(', ') : 'no measurement values from Tuya yet'}${note}`;
    // Local and cloud reports often carry the same values. Log a line only when it differs from the last one.
    if (text === this.lastLogged) {
      return;
    }
    this.lastLogged = text;
    this.log.debug('%s (Matter): %s', this.name, text);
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

  /** Applies a new device name from Tuya. Does nothing if the name is unchanged. */
  async rename(name: string): Promise<void> {
    if (name === this.name) {
      return;
    }
    const previous = this.name;
    this.name = name;
    if (this.matter.updatePlatformAccessories === undefined) {
      this.log.info('"%s" was renamed to "%s" in the Tuya app. This Homebridge version cannot update Matter names while running.', previous, name);
      return;
    }
    try {
      await this.matter.updatePlatformAccessories(
        this.toggles.map((toggle, index) => ({ UUID: this.uuidOf(toggle.code), displayName: this.label(index) })),
      );
      this.log.info('Renamed "%s" to "%s" (Matter). The Home app keeps names it has stored, so rename the accessory there if it still shows the old name.', previous, name);
    } catch (error) {
      this.log.warn('"%s" was renamed to "%s", but Matter did not accept the new name: %s', previous, name, describe(error));
    }
  }

  /** Tries the local connection first. If the device does not confirm, the Tuya cloud is used. */
  private async sendLocally(code: string, value: Value): Promise<boolean> {
    if (!this.localCommand) {
      return false;
    }
    try {
      return await this.localCommand(code, value);
    } catch (error) {
      this.log.debug('%s: local command failed: %s', this.name, describe(error));
      return false;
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

  private async switchTo(code: string, value: boolean, index: number): Promise<void> {
    const wasOn = this.toggles.some(toggle => this.flag(toggle.code) === true);
    const old = this.snapshot();
    this.own.set(code, value);
    try {
      const local = await this.sendLocally(code, value);
      if (!local) {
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
      }
      this.values.set(code, value);
      this.updateWaiting(wasOn, old);
      this.log.info('%s: turned %s (%s)', this.label(index), value ? 'on' : 'off', local ? 'Matter, local' : 'Matter');
      await this.publishMeasurements();
    } finally {
      this.own.delete(code);
    }
  }

  private async push(uuid: string, cluster: string, attributes: Attributes): Promise<void> {
    try {
      await this.matter.updateAccessoryState(uuid, cluster, attributes);
    } catch (error) {
      this.log.debug('%s: Matter update failed: %s', this.name, describe(error));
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
    const wasOn = before.some(flag => flag === true);
    const old = this.snapshot();
    this.online = state.online;
    this.apply(state.status);
    this.toggles.forEach((toggle, index) => {
      const after = this.flag(toggle.code);
      const previous = before[index];
      if (previous !== undefined && after !== undefined && previous !== after && this.own.get(toggle.code) !== after) {
        this.log.info('%s: turned %s (changed outside Matter)', this.label(index), after ? 'on' : 'off');
      }
    });
    this.updateWaiting(wasOn, old);
    await this.publish();
  }
}

export class MatterBridge {
  private readonly outlets = new Map<string, MatterOutlet>();
  /** Accessories that Homebridge knows, with the device they belong to. Undefined if Homebridge did not tell the device. */
  private readonly cached = new Map<string, string | undefined>();
  private syncQueue: Promise<void> = Promise.resolve();
  private stopped = false;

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

  remember(uuid: string, deviceId?: string): void {
    this.cached.set(uuid, deviceId);
  }

  stop(): void {
    this.stopped = true;
  }

  has(deviceId: string): boolean {
    return this.outlets.has(deviceId);
  }

  /** True if the device is shown through Matter now or was in an earlier run (cached Matter accessory). */
  wasShown(deviceId: string, classification: Classification): boolean {
    if (this.outlets.has(deviceId)) {
      return true;
    }
    return classification.capabilities.some(
      capability => capability.kind === 'switch' && this.cached.has(this.uuidFor(`matter:${deviceId}:${capability.code}`)),
    );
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

  /** Accessories of the devices in unknownIds stay although no outlet claims them, because the type of these devices is not known right now. */
  sync(batch: MatterOutlet[], currentIds: Set<string>, log: Log, unknownIds: ReadonlySet<string> = new Set()): Promise<string[]> {
    const result = this.syncQueue.then(() => this.stopped ? [] : this.syncNow(batch, currentIds, log, unknownIds));
    this.syncQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  /** Registers more outlets and removes nothing, for a start without the Tuya Cloud. */
  add(batch: MatterOutlet[], log: Log): Promise<void> {
    const result = this.syncQueue.then(() => this.stopped ? undefined : this.register(batch, log));
    this.syncQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  private async syncNow(batch: MatterOutlet[], currentIds: Set<string>, log: Log, unknownIds: ReadonlySet<string>): Promise<string[]> {
    if (this.stopped) return [];
    const matter = this.matter;
    if (!matter) {
      return [];
    }
    const activeBatch = batch.filter(outlet => currentIds.has(outlet.id) && !this.outlets.has(outlet.id));
    const nextOutlets = new Map(this.outlets);
    for (const outlet of activeBatch) {
      nextOutlets.set(outlet.id, outlet);
    }
    const removed: string[] = [];
    for (const id of nextOutlets.keys()) {
      if (!currentIds.has(id)) {
        removed.push(id);
        nextOutlets.delete(id);
      }
    }
    const wanted = new Set([...nextOutlets.values()].flatMap(outlet => outlet.uuids));
    const maybeUnknown = (deviceId: string | undefined): boolean => (deviceId === undefined ? unknownIds.size > 0 : unknownIds.has(deviceId));
    const gone = new Set([...this.cached].filter(([uuid, deviceId]) => !wanted.has(uuid) && !maybeUnknown(deviceId)).map(([uuid]) => uuid));
    for (const id of removed) {
      for (const uuid of this.outlets.get(id)?.uuids ?? []) {
        gone.add(uuid);
      }
    }

    if (gone.size > 0) {
      const accessories = [...gone].map(UUID => ({ UUID }));
      await matter.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, accessories);
      log.info('Removed %d Matter accessory(ies).', accessories.length);
    }

    for (const id of removed) {
      this.outlets.delete(id);
    }
    for (const uuid of gone) {
      this.cached.delete(uuid);
    }
    if (this.stopped) return removed;

    await this.register(activeBatch, log);
    return removed;
  }

  private async register(batch: MatterOutlet[], log: Log): Promise<void> {
    const matter = this.matter;
    if (!matter || batch.length === 0) {
      return;
    }
    await matter.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, batch.flatMap(outlet => outlet.accessories()));
    for (const outlet of batch) {
      this.outlets.set(outlet.id, outlet);
      for (const uuid of outlet.uuids) {
        this.cached.set(uuid, outlet.id);
      }
    }
    if (this.stopped) return;
    log.info('%d outlet(s) registered with Matter.', batch.length);
    for (const outlet of batch) {
      await outlet.publish();
    }
  }
}
