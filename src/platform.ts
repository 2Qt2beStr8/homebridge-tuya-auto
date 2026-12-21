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
import { carryOverMessage, checkSettings, findSetting, normalizeName, placeOutlets, unmatchedMatterEntries } from './device-settings.js';
import type { DeviceSetting, Placement } from './device-settings.js';
import { classify, summarize } from './engine/classify.js';
import type { DeviceKind } from './engine/classify.js';
import { MatterBridge } from './matter.js';
import type { MatterApi, MatterOutlet } from './matter.js';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js';
import { LOGIN_HINTS, TuyaApi } from './tuya/api.js';
import type { Log } from './tuya/api.js';
import { fetchDevices, fetchStatuses } from './tuya/devices.js';
import type { DeviceState } from './tuya/devices.js';
import { LocalLink, dpCodes, localKeyValid, overlayStatus, toStatus } from './tuya/local.js';
import type { LocalSetting } from './tuya/local.js';
import { TuyaMqtt } from './tuya/mqtt.js';
import type { MqttUpdate } from './tuya/mqtt.js';
import type { DeviceStatus, TuyaDevice } from './tuya/types.js';
import { wantsValve } from './valve.js';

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
  matter?: boolean;
  devices?: (DeviceSetting & LocalSetting)[];
  debug?: boolean;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class TuyaAutoPlatform implements DynamicPlatformPlugin {
  public readonly Service: typeof Service;
  public readonly Characteristic: typeof Characteristic;
  private readonly cached = new Map<string, PlatformAccessory>();
  private readonly handlers = new Map<string, DeviceAccessory>();
  private readonly states = new Map<string, DeviceState>();
  private readonly carriedOver = new Set<string>();
  private readonly links = new Map<string, LocalLink>();
  private readonly localLatest = new Map<string, Map<string, DeviceStatus>>();
  private readonly localSkipped = new Set<string>();
  private readonly matter: MatterBridge;
  private known = new Set<string>();
  private timer: NodeJS.Timeout | undefined;
  private mqtt: TuyaMqtt | undefined;
  private cloud: TuyaApi | undefined;
  private cloudLog: Log | undefined;
  private refreshing = false;
  private synced = false;
  private settingsChecked = false;

  constructor(
    public readonly log: Logging,
    public readonly config: TuyaAutoConfig,
    public readonly api: API,
  ) {
    this.Service = api.hap.Service;
    this.Characteristic = api.hap.Characteristic;
    const matterApi = (api as unknown as { matter?: MatterApi }).matter;
    this.matter = new MatterBridge(matterApi, true, seed => api.hap.uuid.generate(seed));

    if (!this.isConfigured()) {
      this.log.warn('Not configured. Please enter Access ID, Access Secret, app account and password in the plugin settings.');
      return;
    }

    this.api.on('didFinishLaunching', () => {
      this.start().catch((error: unknown) => {
        this.log.error('Startup failed: %s', describe(error));
      });
    });

    this.api.on('shutdown', () => {
      if (this.timer) {
        clearInterval(this.timer);
      }
      this.mqtt?.stop();
      for (const link of this.links.values()) {
        link.stop();
      }
      this.log.debug('Shutting down.');
    });
  }

  configureAccessory(accessory: PlatformAccessory): void {
    this.cached.set(accessory.UUID, accessory);
  }

  configureMatterAccessory(accessory: { UUID: string }): void {
    this.matter.remember(accessory.UUID);
  }

  private isConfigured(): boolean {
    const { accessId, accessKey, username, password } = this.config;
    return Boolean(accessId && accessKey && username && password);
  }

  private anyMatterSetting(): boolean {
    return this.config.matter === true || (this.config.devices ?? []).some(item => item.shownThrough === 'matter');
  }

  private checkDeviceSettings(devices: TuyaDevice[]): void {
    if (this.settingsChecked || devices.length === 0) {
      return;
    }
    this.settingsChecked = true;
    const info = devices.map(device => ({ name: device.name, isOutlet: classify(device).kind === 'outlet' }));
    for (const problem of checkSettings(this.config.devices, info)) {
      if (problem.reason === 'unknown') {
        this.log.warn('Single devices: no device named "%s" in your Tuya account. Check the spelling. If you renamed the device in the Tuya app, change the entry to the new name.', problem.name);
      } else {
        this.log.warn('Single devices: "%s" is not an outlet. Only outlets can be shown through Matter, so the entry is ignored.', problem.name);
      }
    }
  }

  private placeOutlets(devices: TuyaDevice[]): Map<string, Placement> {
    return placeOutlets(
      this.config.devices,
      this.config.matter === true,
      devices.map(device => {
        const result = classify(device);
        return { id: device.id, name: device.name, isOutlet: result.kind === 'outlet', wasMatter: this.matter.wasShown(device.id, result) };
      }),
    );
  }

  private warnCarriedOver(device: TuyaDevice, devices: TuyaDevice[]): void {
    if (this.carriedOver.has(device.id)) {
      return;
    }
    this.carriedOver.add(device.id);
    const unmatched = unmatchedMatterEntries(
      this.config.devices,
      devices.map(item => item.name),
    );
    this.log.warn('%s', carryOverMessage(device.name, unmatched));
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
    if (this.anyMatterSetting() && !this.matter.available) {
      this.log.warn('Matter is not available. Use Homebridge 2 and enable Matter for this bridge. Outlets stay in HomeKit.');
    }
    const cloud = new TuyaApi({ endpoint: this.config.endpoint ?? DEFAULT_ENDPOINT, accessId, accessKey }, log);
    this.cloud = cloud;
    this.cloudLog = log;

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
    this.checkDeviceSettings(devices);
    this.sync(cloud, log, devices);

    this.timer = setInterval(() => {
      this.refresh(cloud, log, homeIds).catch((error: unknown) => {
        log.warn('Status update failed: %s', describe(error));
      });
    }, REFRESH_INTERVAL_MS);
    this.timer.unref();

    this.mqtt = new TuyaMqtt(cloud, log, update => this.applyLiveUpdate(update));
    this.mqtt.start().catch((error: unknown) => {
      log.warn('Live updates unavailable: %s', describe(error));
    });
  }

  private applyLiveUpdate(update: MqttUpdate): void {
    if (update.renamed) {
      this.applyRename(update);
      return;
    }
    this.applyStatus(update.deviceId, update.status, update.online);
  }

  private applyStatus(deviceId: string, status: DeviceStatus[] | undefined, online: boolean | undefined): void {
    const handler = this.handlers.get(deviceId);
    const outlet = this.matter.get(deviceId);
    const previous = this.states.get(deviceId);
    if ((!handler && !outlet) || !previous) {
      return;
    }
    const merged = new Map(previous.status.map(item => [item.code, item]));
    for (const item of status ?? []) {
      merged.set(item.code, item);
    }
    const state: DeviceState = { online: online ?? previous.online, status: [...merged.values()] };
    this.states.set(deviceId, state);
    handler?.update(state);
    this.pushMatter(outlet, state);
  }

  private applyLocal(deviceId: string, incoming: DeviceStatus[]): void {
    const latest = this.localLatest.get(deviceId) ?? new Map<string, DeviceStatus>();
    const changed = incoming.filter(item => latest.get(item.code)?.value !== item.value);
    if (changed.length === 0) {
      return;
    }
    for (const item of incoming) {
      latest.set(item.code, item);
    }
    this.localLatest.set(deviceId, latest);
    this.applyStatus(deviceId, changed, undefined);
  }

  private withLocal(deviceId: string, state: DeviceState): DeviceState {
    const latest = this.localLatest.get(deviceId);
    if (!latest || this.links.get(deviceId)?.connected !== true) {
      return state;
    }
    return { ...state, status: overlayStatus(state.status, latest) };
  }

  private startLocal(devices: TuyaDevice[], log: Log): void {
    for (const device of devices) {
      if (this.links.has(device.id) || this.localSkipped.has(device.id)) {
        continue;
      }
      const wanted = normalizeName(device.name);
      const entry = (this.config.devices ?? []).find(item => typeof item.name === 'string' && normalizeName(item.name) === wanted);
      const ip = entry?.localIp?.trim();
      const key = entry?.localKey?.trim();
      if (!ip && !key) {
        continue;
      }
      if (!ip || !key || !localKeyValid(key)) {
        this.localSkipped.add(device.id);
        this.log.warn('%s: the local connection needs an IP address and a local key with 16 characters. The device stays on the cloud.', device.name);
        continue;
      }
      const codes = dpCodes(device.schema.map(entryOf => entryOf.code));
      const link = new LocalLink({ deviceId: device.id, name: device.name, ip, key }, log, dps => {
        this.applyLocal(device.id, toStatus(dps, codes));
      });
      this.links.set(device.id, link);
      link.start();
    }
  }

  /** Closes the local connection of devices that are no longer in the Tuya account. */
  private stopRemovedLinks(devices: TuyaDevice[]): void {
    const current = new Set(devices.map(device => device.id));
    for (const [id, link] of [...this.links]) {
      if (!current.has(id)) {
        link.stop();
        this.links.delete(id);
        this.localLatest.delete(id);
      }
    }
  }

  private applyRename(update: MqttUpdate): void {
    const handler = this.handlers.get(update.deviceId);
    if (update.name !== undefined && handler) {
      handler.rename(update.name);
      return;
    }
    const outlet = this.matter.get(update.deviceId);
    if (update.name !== undefined && outlet) {
      this.renameOutlet(outlet, update.name);
      return;
    }
    this.reloadDevices();
  }

  private renameOutlet(outlet: MatterOutlet, name: string): void {
    outlet.rename(name).catch((error: unknown) => {
      this.log.warn('Could not rename a Matter outlet: %s', describe(error));
    });
  }

  private reloadDevices(): void {
    const cloud = this.cloud;
    const log = this.cloudLog;
    if (!cloud || !log || this.refreshing) {
      return;
    }
    this.refreshing = true;
    fetchDevices(cloud, log)
      .then(({ devices }) => {
        this.sync(cloud, log, devices);
      })
      .catch((error: unknown) => {
        log.warn('Could not read the device list: %s', describe(error));
      })
      .finally(() => {
        this.refreshing = false;
      });
  }

  private pushMatter(outlet: MatterOutlet | undefined, state: DeviceState): void {
    outlet?.update(state).catch((error: unknown) => {
      this.log.debug('Matter update failed: %s', describe(error));
    });
  }

  private sync(cloud: TuyaApi, log: Log, devices: TuyaDevice[]): void {
    const seen = new Set<string>();
    const added: PlatformAccessory[] = [];
    const matterBatch: MatterOutlet[] = [];
    const first = !this.synced;
    this.synced = true;
    const placement = this.placeOutlets(devices);

    if (devices.length > 0) {
      this.known = new Set(devices.map(device => device.id));
    }

    for (const device of devices) {
      const uuid = this.api.hap.uuid.generate(device.id);
      const existing = this.handlers.get(device.id);
      if (existing) {
        seen.add(uuid);
        existing.rename(device.name);
        continue;
      }
      const knownOutlet = this.matter.get(device.id);
      if (knownOutlet) {
        this.renameOutlet(knownOutlet, device.name);
        continue;
      }
      const result = classify(device);
      const valve = result.kind === 'switch' && wantsValve(findSetting(this.config.devices, device.name)?.shownAs, device.category);
      this.log.info('%s: %s', device.name, valve ? 'valve' : result.kind);
      log.debug('%s: capabilities: %s', device.name, summarize(result));
      if (result.unhandled.length > 0) {
        log.debug('%s: not handled yet: %s', device.name, result.unhandled.join(', '));
      }

      const place = placement.get(device.id);
      if (result.kind === 'outlet' && place?.matter === true) {
        const outlet = this.matter.create(cloud, log, device, result);
        if (outlet) {
          outlet.localActive = (): boolean => this.links.get(device.id)?.connected === true;
          if (place.carriedOver) {
            this.warnCarriedOver(device, devices);
          }
          this.states.set(device.id, { online: device.online, status: device.status });
          matterBatch.push(outlet);
          continue;
        }
      }

      seen.add(uuid);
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
      const handler = new DeviceAccessory(this.api, cloud, log, accessory, device, result, valve);
      handler.rename(device.name);
      this.handlers.set(device.id, handler);
    }

    this.startLocal(devices, log);
    if (devices.length > 0) {
      this.stopRemovedLinks(devices);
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

    this.matter
      .sync(matterBatch, new Set(devices.map(device => device.id)), log)
      .then(removed => {
        for (const id of removed) {
          this.states.delete(id);
        }
      })
      .catch((error: unknown) => {
        this.log.warn('Matter setup failed: %s', describe(error));
      });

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
      this.log.info('Removed %d accessory(ies) that no longer exist in the Tuya account or moved to Matter.', stale.length);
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
      for (const [id, cloudState] of states) {
        const handler = this.handlers.get(id);
        const outlet = this.matter.get(id);
        if (handler || outlet) {
          const state = this.withLocal(id, cloudState);
          this.states.set(id, state);
          if (state.name !== undefined) {
            handler?.rename(state.name);
            if (outlet) {
              this.renameOutlet(outlet, state.name);
            }
          }
          handler?.update(state);
          this.pushMatter(outlet, state);
        }
      }
    } finally {
      this.refreshing = false;
    }
  }
}
