import type {
  API,
  Characteristic,
  DynamicPlatformPlugin,
  Logging,
  PlatformAccessory,
  PlatformConfig,
  Service,
} from 'homebridge';
import { DeviceAccessory } from './accessories/device-accessory.js';
import { classify, summarize } from './engine/classify.js';
import type { DeviceKind } from './engine/classify.js';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js';
import { LOGIN_HINTS, TuyaApi } from './tuya/api.js';
import type { Log } from './tuya/api.js';
import { fetchDevices, fetchStatuses } from './tuya/devices.js';
import type { DeviceState } from './tuya/devices.js';
import { TuyaMqtt } from './tuya/mqtt.js';
import type { MqttUpdate } from './tuya/mqtt.js';
import type { TuyaDevice } from './tuya/types.js';

const DEFAULT_ENDPOINT = 'https://openapi.tuyaeu.com';
const REFRESH_INTERVAL_MS = 120_000;
const EXPOSED_KINDS: DeviceKind[] = ['outlet', 'switch', 'light', 'cover', 'climate-sensor', 'sensor'];

export interface TuyaAutoConfig extends PlatformConfig {
  accessId?: string;
  accessKey?: string;
  endpoint?: string;
  countryCode?: number;
  username?: string;
  password?: string;
  appSchema?: 'smartlife' | 'tuyaSmart';
  debug?: boolean;
}

export class TuyaAutoPlatform implements DynamicPlatformPlugin {
  public readonly Service: typeof Service;
  public readonly Characteristic: typeof Characteristic;
  private readonly cached = new Map<string, PlatformAccessory>();
  private readonly handlers = new Map<string, DeviceAccessory>();
  private readonly states = new Map<string, DeviceState>();
  private known = new Set<string>();
  private timer: NodeJS.Timeout | undefined;
  private mqtt: TuyaMqtt | undefined;
  private refreshing = false;
  private synced = false;

  constructor(
    public readonly log: Logging,
    public readonly config: TuyaAutoConfig,
    public readonly api: API,
  ) {
    this.Service = api.hap.Service;
    this.Characteristic = api.hap.Characteristic;

    if (!this.isConfigured()) {
      this.log.warn('Not configured. Please enter Access ID, Access Secret, app account and password in the plugin settings.');
      return;
    }

    this.api.on('didFinishLaunching', () => {
      this.start().catch((error: unknown) => {
        this.log.error('Startup failed: %s', error instanceof Error ? error.message : String(error));
      });
    });

    this.api.on('shutdown', () => {
      if (this.timer) {
        clearInterval(this.timer);
      }
      this.mqtt?.stop();
      this.log.debug('Shutting down.');
    });
  }

  configureAccessory(accessory: PlatformAccessory): void {
    this.cached.set(accessory.UUID, accessory);
  }

  private isConfigured(): boolean {
    const { accessId, accessKey, username, password } = this.config;
    return Boolean(accessId && accessKey && username && password);
  }

  private createLog(): Log {
    const debug = this.config.debug === true;
    return {
      info: (message, ...parameters) => this.log.info(message, ...parameters),
      warn: (message, ...parameters) => this.log.warn(message, ...parameters),
      error: (message, ...parameters) => this.log.error(message, ...parameters),
      debug: (message, ...parameters) => {
        if (debug) {
          this.log.info(`[debug] ${message}`, ...parameters);
        } else {
          this.log.debug(message, ...parameters);
        }
      },
    };
  }

  private async start(): Promise<void> {
    const { accessId, accessKey, username, password } = this.config;
    if (!accessId || !accessKey || !username || !password) {
      return;
    }

    const log = this.createLog();
    const cloud = new TuyaApi({ endpoint: this.config.endpoint ?? DEFAULT_ENDPOINT, accessId, accessKey }, log);

    const login = await cloud.login({
      countryCode: this.config.countryCode ?? 49,
      username,
      password,
      appSchema: this.config.appSchema ?? 'smartlife',
    });
    if (!login.success) {
      this.log.error('Login to Tuya Cloud failed (code %s): %s', login.code, LOGIN_HINTS[login.code] ?? login.msg);
      return;
    }
    this.log.info('Logged in to Tuya Cloud.');

    const { devices, homeIds } = await fetchDevices(cloud, log);
    this.log.info('Found %d device(s). %d cached accessories.', devices.length, this.cached.size);
    this.sync(cloud, log, devices);

    this.timer = setInterval(() => {
      this.refresh(cloud, log, homeIds).catch((error: unknown) => {
        log.warn('Status update failed: %s', error instanceof Error ? error.message : String(error));
      });
    }, REFRESH_INTERVAL_MS);
    this.timer.unref();

    this.mqtt = new TuyaMqtt(cloud, log, update => this.applyLiveUpdate(update));
    this.mqtt.start().catch((error: unknown) => {
      log.warn('Live updates unavailable: %s', error instanceof Error ? error.message : String(error));
    });
  }

  private applyLiveUpdate(update: MqttUpdate): void {
    const handler = this.handlers.get(update.deviceId);
    const previous = this.states.get(update.deviceId);
    if (!handler || !previous) {
      return;
    }
    const merged = new Map(previous.status.map(item => [item.code, item]));
    for (const item of update.status ?? []) {
      merged.set(item.code, item);
    }
    const state: DeviceState = { online: update.online ?? previous.online, status: [...merged.values()] };
    this.states.set(update.deviceId, state);
    handler.update(state);
  }

  private sync(cloud: TuyaApi, log: Log, devices: TuyaDevice[]): void {
    const seen = new Set<string>();
    const added: PlatformAccessory[] = [];
    const first = !this.synced;
    this.synced = true;

    if (devices.length > 0) {
      this.known = new Set(devices.map(device => device.id));
    }

    for (const device of devices) {
      const uuid = this.api.hap.uuid.generate(device.id);
      seen.add(uuid);
      if (this.handlers.has(device.id)) {
        continue;
      }
      const result = classify(device);
      this.log.info('%s: %s', device.name, result.kind);
      log.debug('%s: capabilities: %s', device.name, summarize(result));
      if (result.unhandled.length > 0) {
        log.debug('%s: not handled yet: %s', device.name, result.unhandled.join(', '));
      }
      if (!EXPOSED_KINDS.includes(result.kind)) {
        this.log.warn('%s: %s devices are not available in HomeKit yet.', device.name, result.kind);
        continue;
      }

      let accessory = this.cached.get(uuid);
      if (!accessory) {
        accessory = new this.api.platformAccessory(device.name, uuid);
        this.cached.set(uuid, accessory);
        added.push(accessory);
      }
      accessory.context['deviceId'] = device.id;
      this.states.set(device.id, { online: device.online, status: device.status });
      this.handlers.set(device.id, new DeviceAccessory(this.api, cloud, log, accessory, device, result));
    }

    if (added.length > 0) {
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, added);
    }
    if (first || added.length > 0) {
      this.log.info('%d accessory(ies) active, %d newly added.', this.handlers.size, added.length);
    }

    if (devices.length === 0) {
      if (this.cached.size > 0) {
        this.log.warn('Tuya returned no devices. Keeping %d cached accessory(ies) unchanged.', this.cached.size);
      }
      return;
    }

    const stale = [...this.cached.values()].filter(accessory => !seen.has(accessory.UUID));
    if (stale.length > 0) {
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, stale);
      for (const accessory of stale) {
        this.cached.delete(accessory.UUID);
        const deviceId = accessory.context['deviceId'];
        if (typeof deviceId === 'string') {
          this.handlers.delete(deviceId);
          this.states.delete(deviceId);
        }
      }
      this.log.info('Removed %d accessory(ies) that no longer exist in the Tuya account.', stale.length);
    }
  }

  private async refresh(cloud: TuyaApi, log: Log, homeIds: string[]): Promise<void> {
    if (this.refreshing) {
      return;
    }
    this.refreshing = true;
    try {
      const states = await fetchStatuses(cloud, homeIds);
      const added = [...states.keys()].some(id => !this.known.has(id));
      const removed = states.size > 0 && [...this.known].some(id => !states.has(id));
      if (added || removed) {
        log.debug('The device list changed. Reading the devices again.');
        const { devices } = await fetchDevices(cloud, log);
        this.sync(cloud, log, devices);
      }
      for (const [id, state] of states) {
        const handler = this.handlers.get(id);
        if (handler) {
          this.states.set(id, state);
          handler.update(state);
        }
      }
    } finally {
      this.refreshing = false;
    }
  }
}
