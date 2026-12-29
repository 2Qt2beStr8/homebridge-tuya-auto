import { join } from 'node:path';
import type {
  API,
  Characteristic,
  DynamicPlatformPlugin,
  Logging,
  PlatformAccessory,
  PlatformConfig,
  Service,
} from 'homebridge';
import { ApplianceAccessory } from './accessories/appliance-accessory.js';
import { DeviceAccessory } from './accessories/device-accessory.js';
import { ExtraAccessory } from './accessories/extra-accessory.js';
import { carryOverMessage, checkSettings, findSetting, placeOutlets, unmatchedMatterEntries, wantsWatch } from './device-settings.js';
import type { DeviceSetting, Placement } from './device-settings.js';
import { classify, summarize } from './engine/classify.js';
import type { Classification, DeviceKind } from './engine/classify.js';
import { classifyExtra } from './engine/extra.js';
import { minutesSetting } from './left-on.js';
import { planLocal } from './local-plan.js';
import { ReportLog } from './local-report.js';
import { outletPower } from './readings.js';
import { MatterBridge } from './matter.js';
import type { MatterApi, MatterOutlet } from './matter.js';
import { RetryPlan, errorKind, formatWait, loginFailureKind } from './retry.js';
import type { FailureKind } from './retry.js';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js';
import { TuyaApi, cloudHint } from './tuya/api.js';
import type { Log } from './tuya/api.js';
import { TuyaCloudError, fetchDeviceStatus, fetchDevices, fetchDpIds, fetchStatuses, issueProperty, listHomeIds, sendCommands } from './tuya/devices.js';
import type { DeviceState } from './tuya/devices.js';
import { Discovery } from './tuya/discovery.js';
import { LocalLink, dpCodes, localCodes, localKeyValid, measureIds, overlayStatus, resolveDpIds, toStatus } from './tuya/local.js';
import type { FoundProtocol, LocalSetting } from './tuya/local.js';
import { fetchLocalKey, shouldRecheckKey } from './tuya/local-key.js';
import { TuyaMqtt } from './tuya/mqtt.js';
import type { MqttUpdate } from './tuya/mqtt.js';
import { ProtocolStore } from './tuya/protocol-store.js';
import { EnergyCounter } from './energy-counter.js';
import { ENERGY_FILE, EnergyStore } from './energy-store.js';
import { RUN_FILE, RunStore } from './run-store.js';
import { priceHint, readPrice } from './run-text.js';
import { START_FILE, StartStore } from './start-store.js';
import type { StartData } from './start-store.js';
import type { DeviceStatus, TuyaDevice } from './tuya/types.js';
import { connectedMessage } from './ui-message.js';
import { VALVE_DEFAULT_SECONDS, VALVE_MAX_SECONDS, VALVE_MIN_SECONDS, clampDuration, countdownFor, countdownValue, limitStoredDuration, wantsValve, withoutPresetRunTime } from './valve.js';
import { runTimeFailureMessage } from './valve-shutdown.js';
import type { Delivery } from './valve-shutdown.js';

const DEFAULT_ENDPOINT = 'https://openapi.tuyaeu.com';
const REFRESH_INTERVAL_MS = 120_000;
/** While live updates arrive, only every fifth status update is done (every 10 minutes). Tuya limits the requests per month. */
const LIVE_SKIPS = 4;
/** In the storage folder of Homebridge. */
const PROTOCOL_FILE = 'tuya-auto-protocols.json';
/** A change within this time after an order of the plugin comes from that order. The state is read 8 seconds after the command. */
const OWN_SWITCH_MS = 20_000;
/** Context key of the sensors of a watched appliance: the ID of its device. */
const APPLIANCE_OF = 'applianceOf';
/** The same failure of the status updates is reported at most this often. */
const FAILURE_REPEAT_MS = 3_600_000;
/** Longest wait before the schema of a device that Tuya did not give is read again. */
const SCHEMA_RETRY_MAX_MS = 6 * 3_600_000;
const EXPOSED_KINDS: DeviceKind[] = ['outlet', 'switch', 'light', 'cover', 'climate-sensor', 'sensor'];
/** How long the plugin waits until the device confirms a command that was sent locally. */
const LOCAL_CONFIRM_MS = 4_000;
const LOCAL_CONFIRM_STEP_MS = 100;
const LOCAL_SWITCH_LIMIT = 2;
/** After that many commands without a confirmation, the cloud is used this long. Then the local connection gets one new try. */
const LOCAL_SWITCH_PAUSE_MS = 600_000;
const DISCOVERY_WARNING_MS = 60_000;
/** Retry temporary failures while reading a local key from Tuya Cloud. */
const LOCAL_KEY_RETRY_MS = 60_000;
/** If the login takes longer than this, the devices with a local connection start without waiting for the Tuya Cloud. */
const OFFLINE_START_MS = 10_000;
/** What is needed for a start without the Tuya Cloud is saved this long after a change, because several changes come together. */
const START_SAVE_MS = 10_000;
/** The counted energy is written to its file this often, and when Homebridge stops. */
const ENERGY_SAVE_MS = 900_000;

export interface TuyaAutoConfig extends PlatformConfig {
  accessId?: string;
  accessKey?: string;
  endpoint?: string;
  countryCode?: number;
  username?: string;
  password?: string;
  appSchema?: 'smartlife' | 'tuyaSmart';
  matter?: boolean;
  experimentalDevices?: boolean;
  localConnection?: boolean;
  /** Price of one kilowatt hour, for the cost of a run. */
  energyPrice?: number;
  currency?: string;
  /** Language of the sensor names of watched outlets. */
  sensorLanguage?: 'en' | 'de';
  /** Counts the energy of all outlets that measure their power, by day and month. */
  energyTotals?: boolean;
  devices?: (DeviceSetting & LocalSetting)[];
  debug?: boolean;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The message of an error, with advice if Tuya answered with a known code. */
export function describeWithHint(error: unknown): string {
  const hint = error instanceof TuyaCloudError ? cloudHint(error.code) : undefined;
  return hint ? `${describe(error)} ${hint}` : describe(error);
}

const sleep = (ms: number): Promise<void> => new Promise<void>(resolve => setTimeout(resolve, ms));

export class TuyaAutoPlatform implements DynamicPlatformPlugin {
  public readonly Service: typeof Service;
  public readonly Characteristic: typeof Characteristic;
  private readonly cached = new Map<string, PlatformAccessory>();
  private readonly handlers = new Map<string, DeviceAccessory | ExtraAccessory>();
  private readonly states = new Map<string, DeviceState>();
  private readonly carriedOver = new Set<string>();
  private readonly links = new Map<string, LocalLink>();
  private readonly localLatest = new Map<string, Map<string, DeviceStatus>>();
  private readonly localReports = new ReportLog();
  private protocolStore: ProtocolStore | undefined;
  private startStore: StartStore | undefined;
  private startSaveTimer: NodeJS.Timeout | undefined;
  /** The device list of the Tuya Cloud was read in this run. Until then the data of the last start helps out. */
  private cloudReady = false;
  /** What was kept from the last start. Undefined until it is needed, or if there is nothing. */
  private kept: StartData | undefined;
  private offlineTimer: NodeJS.Timeout | undefined;
  /** Devices that wait for their first local answer after a start without the Tuya Cloud. */
  private readonly waiting = new Map<string, TuyaDevice>();
  /** The last device list of the Tuya Cloud, and the data point numbers that Tuya told. */
  private listed: TuyaDevice[] = [];
  private readonly tuyaDpIds = new Map<string, Map<string, number>>();
  private readonly appliances = new Map<string, ApplianceAccessory>();
  /** Outlets whose energy is counted all the time. */
  private readonly counters = new Map<string, { name: string; counter: EnergyCounter; power: (state: DeviceState) => number | undefined }>();
  private energyStore: EnergyStore | undefined;
  private priceChecked = false;
  private energyTimer: NodeJS.Timeout | undefined;
  /** What the Tuya Cloud last said about the reachability of a device. A device with a local connection counts as reachable anyway. */
  private readonly cloudOnline = new Map<string, boolean>();
  /** Live messages that arrive while the status of all devices is being read. They are newer than the answer. */
  private newer: Map<string, { online: boolean | undefined; status: Map<string, DeviceStatus> }> | undefined;
  private refreshFailure: { text: string; at: number } | undefined;
  private readonly localSkipped = new Set<string>();
  private readonly localPending = new Set<string>();
  /** Keys that the plugin read from the Tuya Cloud, with the device, its IP address from the settings and the time of the last check. */
  private readonly cloudKeys = new Map<string, { device: TuyaDevice; ip: string | undefined; key: string; checkedAt: number }>();
  /** Devices for which the failed reading of the key was already reported. */
  private readonly keyWarned = new Set<string>();
  private readonly keyRetryTimers = new Map<string, NodeJS.Timeout>();
  private readonly localSwitchFailures = new Map<string, number>();
  /** Devices that did not confirm local commands, with the time until which the cloud switches them. */
  private readonly localSwitchOff = new Map<string, number>();
  private readonly dpIds = new Map<string, Map<string, number>>();
  private readonly valveIds = new Set<string>();
  private readonly matter: MatterBridge;
  private discovery: Discovery | undefined;
  /** Devices whose address came from the search in the network, not from the settings. Only these follow a new IP address. */
  private readonly foundInNetwork = new Set<string>();
  private readonly discoveryWatches = new Map<string, () => void>();
  private readonly discoveryHints = new Map<string, NodeJS.Timeout>();
  private known = new Set<string>();
  private timer: NodeJS.Timeout | undefined;
  private readonly startPlan = new RetryPlan();
  private startTimer: NodeJS.Timeout | undefined;
  private stopped = false;
  private matterWarned = false;
  private mqtt: TuyaMqtt | undefined;
  private cloud: TuyaApi | undefined;
  private cloudLog: Log | undefined;
  private refreshing = false;
  private synced = false;
  private settingsChecked = false;
  /** When the device list is read again because the schema of a device is missing. Undefined if none is missing. */
  private schemaRetryAt: number | undefined;
  private schemaRetries = 0;
  /** Devices for which the missing schema was already reported. */
  private readonly schemaWarned = new Set<string>();
  private skippedRefreshes = 0;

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
      this.begin();
    });

    this.api.on('shutdown', () => {
      this.stopped = true;
      if (this.startTimer) {
        clearTimeout(this.startTimer);
      }
      if (this.timer) {
        clearInterval(this.timer);
      }
      for (const timer of this.keyRetryTimers.values()) {
        clearTimeout(timer);
      }
      this.keyRetryTimers.clear();
      this.stopCounters();
      this.stopOfflineTimer();
      if (this.startSaveTimer) {
        this.saveStart();
      }
      this.mqtt?.stop();
      this.matter.stop();
      for (const timer of this.discoveryHints.values()) {
        clearTimeout(timer);
      }
      this.discoveryHints.clear();
      for (const appliance of this.appliances.values()) {
        appliance.close();
      }
      for (const unwatch of this.discoveryWatches.values()) {
        unwatch();
      }
      this.discoveryWatches.clear();
      this.foundInNetwork.clear();
      this.discovery?.stop();
      for (const link of this.links.values()) {
        link.stop();
      }
      this.log.debug('Shutting down.');
    });
  }

  configureAccessory(accessory: PlatformAccessory): void {
    this.cached.set(accessory.UUID, accessory);
  }

  configureMatterAccessory(accessory: { UUID: string; context?: Record<string, unknown> }): void {
    const deviceId = accessory.context?.['deviceId'];
    this.matter.remember(accessory.UUID, typeof deviceId === 'string' ? deviceId : undefined);
  }

  private isConfigured(): boolean {
    const { accessId, accessKey, username, password } = this.config;
    return Boolean(accessId && accessKey && username && password);
  }

  private anyMatterSetting(): boolean {
    return this.config.matter === true || (this.config.devices ?? []).some(item => item.shownThrough === 'matter');
  }

  private applianceUuid(deviceId: string): string {
    return this.api.hap.uuid.generate(`appliance:${deviceId}`);
  }

  /** The sensors of a watched appliance stay as long as the device exists, also while its schema cannot be read. */
  private keepAppliance(device: TuyaDevice, seen: Set<string>): void {
    const appliance = this.appliances.get(device.id);
    appliance?.rename(device.name);
    if (appliance || (device.schemaMissing && wantsWatch(findSetting(this.config.devices, device.name, device.id)))) {
      seen.add(this.applianceUuid(device.id));
    }
  }

  private addAppliance(device: TuyaDevice, classification: Classification, simple: boolean, log: Log, seen: Set<string>, added: PlatformAccessory[]): void {
    const own = findSetting(this.config.devices, device.name, device.id);
    // It may exist already, for example if Matter could not register the outlet and it is created again.
    if (!own || this.appliances.has(device.id)) {
      return;
    }
    const setting = this.neverOff(own, device.name);
    const found = classification.capabilities.find((item): item is Extract<typeof item, { kind: 'power' }> => item.kind === 'power');
    if (setting.appliance === true && !found) {
      this.log.warn('%s: does not report its power, so the plugin cannot tell whether the appliance is running.', device.name);
    }
    if (minutesSetting(setting.maxOnMinutes) !== undefined && !simple) {
      this.log.warn('%s: only outlets and plain switches can be watched for being left on, so this setting is ignored.', device.name);
    }
    if (minutesSetting(setting.standbyOffMinutes) !== undefined && !(setting.appliance === true && found && simple)) {
      this.log.warn('%s: the standby can only be switched off for an outlet whose appliance is watched, so this setting is ignored.', device.name);
    }
    if (minutesSetting(setting.alwaysOnMinutes) !== undefined && !simple) {
      this.log.warn('%s: only outlets and plain switches can be watched for running all the time, so this setting is ignored.', device.name);
    }
    if (setting.alwaysOnAction === 'on' && minutesSetting(setting.alwaysOnMinutes) === undefined) {
      this.log.warn('%s: is only switched on again if "Should always run" has a time, so this setting is ignored.', device.name);
    }
    const tasks = {
      power: found,
      appliance: setting.appliance === true && found !== undefined,
      leftOn: simple && minutesSetting(setting.maxOnMinutes) !== undefined,
      alwaysOn: simple && minutesSetting(setting.alwaysOnMinutes) !== undefined,
    };
    if (!tasks.appliance && !tasks.leftOn && !tasks.alwaysOn) {
      return;
    }
    const uuid = this.applianceUuid(device.id);
    let accessory = this.cached.get(uuid);
    if (!accessory) {
      accessory = new this.api.platformAccessory(device.name, uuid);
      this.cached.set(uuid, accessory);
      added.push(accessory);
    }
    accessory.context[APPLIANCE_OF] = device.id;
    const { standbyOffMinutes, ...others } = setting;
    const used = simple && standbyOffMinutes !== undefined ? { ...others, standbyOffMinutes } : others;
    const appliance = new ApplianceAccessory(this.api, log, accessory, device, classification, tasks, used, {
      send: code => this.switchOutlet(device, code, false),
      switchOn: code => this.switchOutlet(device, code, true),
      read: () => this.readOutlet(device.id),
      fresh: () => this.links.get(device.id)?.connected === true,
      record: run => {
        new RunStore(join(this.api.user.storagePath(), RUN_FILE), message => {
          this.log.debug('The run could not be saved for the settings page: %s', message);
        }).add(device.id, accessory.displayName, run);
      },
      price: readPrice(this.config.energyPrice, this.config.currency),
      language: this.config.sensorLanguage === 'de' ? 'de' : 'en',
    });
    appliance.rename(device.name);
    this.appliances.set(device.id, appliance);
    this.states.set(device.id, { online: device.online, status: device.status });
    seen.add(uuid);
    if (appliance.limit !== undefined) {
      this.log.info('%s: the appliance is watched. It counts as running from %s W.', device.name, appliance.limit.toFixed(1));
    }
    const limits = appliance.alwaysOnLimits;
    if (limits) {
      const idle = limits.watts === undefined ? '' : `, or if it uses less than ${limits.watts.toFixed(1)} W for ${setting.alwaysOnMinutes} minutes`;
      this.log.info('%s: should always run. The plugin tells if the outlet is off or cannot be reached for %s minutes%s.%s', device.name, limits.outletMinutes, idle, setting.alwaysOnAction === 'on' ? ' If it is switched off, the plugin switches it on again.' : '');
    }
    if (tasks.leftOn) {
      this.log.info('%s: after %s minutes the outlet counts as left on%s.', device.name, setting.maxOnMinutes, setting.maxOnAction === 'off' ? ' and is switched off' : '');
    }
  }

  private checkPrice(): void {
    const hint = priceHint(readPrice(this.config.energyPrice, this.config.currency));
    if (hint !== undefined && !this.priceChecked) {
      this.priceChecked = true;
      this.log.warn(hint);
    }
  }

  /** Counts the energy of an outlet by day and month, if that is turned on and the outlet measures its power. */
  private addCounter(device: TuyaDevice, classification: Classification): void {
    const power = classification.capabilities.find((item): item is Extract<typeof item, { kind: 'power' }> => item.kind === 'power');
    if (this.config.energyTotals !== true || !power || this.counters.has(device.id)) {
      return;
    }
    const store = (this.energyStore ??= new EnergyStore(join(this.api.user.storagePath(), ENERGY_FILE), message => {
      this.log.debug('The counted energy could not be saved: %s', message);
    }));
    if (!this.energyTimer) {
      this.energyTimer = setInterval(() => {
        store.flush();
      }, ENERGY_SAVE_MS);
      this.energyTimer.unref();
    }
    const switches = classification.capabilities.filter(item => item.kind === 'switch').map(item => item.code);
    const entry = {
      name: device.name,
      counter: new EnergyCounter((part, at) => {
        store.add(device.id, entry.name, part, at);
      }),
      power: (state: DeviceState): number | undefined => outletPower(state, switches, power),
    };
    this.counters.set(device.id, entry);
    this.countEnergy(device.id, { online: device.online, status: device.status });
  }

  private countEnergy(deviceId: string, state: DeviceState): void {
    const entry = this.counters.get(deviceId);
    if (entry) {
      entry.name = state.name ?? entry.name;
      entry.counter.update(entry.power(state), this.links.get(deviceId)?.connected === true);
    }
  }

  private stopCounters(): void {
    clearInterval(this.energyTimer);
    this.energyTimer = undefined;
    for (const { counter } of this.counters.values()) {
      counter.stop();
    }
    this.counters.clear();
    this.energyStore?.flush();
  }

  /** The plugin never switches off an outlet that should always run, also if other settings of the same entry say so. */
  private neverOff(setting: DeviceSetting, name: string): DeviceSetting {
    const { standbyOffMinutes, maxOnMinutes, maxOnAction, ...rest } = setting;
    if (minutesSetting(setting.alwaysOnMinutes) === undefined) {
      return setting;
    }
    if (minutesSetting(standbyOffMinutes) !== undefined || minutesSetting(maxOnMinutes) !== undefined) {
      this.log.warn('%s: should always run. So the settings for "left on"%s and for switching off the standby are ignored.', name, maxOnAction === 'off' ? ' with switching off' : '');
    }
    return rest;
  }

  /** Switches an outlet by order of the plugin, through the local network if possible. */
  private async switchOutlet(device: TuyaDevice, code: string, value: boolean): Promise<Delivery> {
    const shown = this.matter.get(device.id) ?? this.handlers.get(device.id);
    const release = shown instanceof ExtraAccessory ? undefined : shown?.expect(code, value);
    try {
      if (await this.switchLocally(device, code, value)) {
        return 'local';
      }
      if (!this.cloud) {
        throw new Error('no connection to the Tuya Cloud');
      }
      await sendCommands(this.cloud, device.id, [{ code, value }]);
      return 'cloud';
    } finally {
      setTimeout(() => release?.(), OWN_SWITCH_MS).unref();
    }
  }

  private async readOutlet(deviceId: string): Promise<readonly DeviceStatus[]> {
    if (!this.cloud) {
      throw new Error('no connection to the Tuya Cloud');
    }
    const status = await fetchDeviceStatus(this.cloud, deviceId);
    if (this.links.get(deviceId)?.connected !== true) {
      this.applyStatus(deviceId, status, undefined);
    }
    return status;
  }

  private checkDeviceSettings(devices: TuyaDevice[]): void {
    if (this.settingsChecked || devices.length === 0) {
      return;
    }
    this.settingsChecked = true;
    const info = devices.map(device => ({ id: device.id, name: device.name, isOutlet: device.schemaMissing !== undefined || classify(device).kind === 'outlet' }));
    for (const problem of checkSettings(this.config.devices, info)) {
      if (problem.reason === 'empty') {
        this.log.warn('Single devices: entry %s has neither a device name nor a device ID, so it is ignored.', problem.name);
      } else if (problem.reason === 'unknown') {
        this.log.warn('Single devices: no device "%s" in your Tuya account. Check the spelling. If you renamed the device in the Tuya app, change the entry to the new name, or enter the device ID instead: an entry with the ID keeps working after a rename.', problem.name);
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
    const unmatched = unmatchedMatterEntries(this.config.devices, devices);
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

  /** Starts the connection to the Tuya Cloud. If that fails, it is tried again later, one try at a time. */
  private begin(): void {
    if (this.stopped || !this.startPlan.begin()) {
      return;
    }
    this.start()
      .then(failure => {
        if (failure === undefined) {
          this.startPlan.succeeded();
        } else {
          this.startOffline();
          this.scheduleStart(failure);
        }
      })
      .catch((error: unknown) => {
        if (this.stopped) {
          return;
        }
        this.log.error('Startup failed: %s', describeWithHint(error));
        this.startOffline();
        this.scheduleStart(errorKind(error));
      });
  }

  private scheduleStart(kind: FailureKind): void {
    if (this.stopped) {
      return;
    }
    const delay = this.startPlan.failed(kind);
    if (kind === 'credentials') {
      this.log.warn('Trying to log in again in %s, in case the settings or the Tuya project were corrected.', formatWait(delay));
    } else {
      this.log.warn('Trying to connect to the Tuya Cloud again in %s.', formatWait(delay));
    }
    if (this.startTimer) {
      clearTimeout(this.startTimer);
    }
    this.startTimer = setTimeout(() => {
      this.startTimer = undefined;
      this.begin();
    }, delay);
    this.startTimer.unref();
  }

  /** Returns what kind of failure to wait for, or undefined if the start worked, there is nothing to start, or Homebridge is shutting down. */
  private async start(): Promise<FailureKind | undefined> {
    const { accessId, accessKey, username, password } = this.config;
    if (!accessId || !accessKey || !username || !password) {
      return undefined;
    }

    const log = this.createLog();
    if (this.anyMatterSetting() && !this.matter.available && !this.matterWarned) {
      this.matterWarned = true;
      this.log.warn('Matter is not available. Use Homebridge 2 and enable Matter for this bridge. Outlets stay in HomeKit.');
    }
    let cloud: TuyaApi;
    try {
      // The same one in every attempt: devices that started without the Tuya Cloud already use it.
      cloud = this.cloud ?? new TuyaApi({ endpoint: this.config.endpoint ?? DEFAULT_ENDPOINT, accessId, accessKey }, log);
    } catch (error) {
      this.log.error('The Tuya Cloud settings cannot be used: %s', describe(error));
      return 'credentials';
    }
    this.cloud = cloud;
    this.cloudLog = log;
    this.stopOfflineTimer();
    this.offlineTimer = setTimeout(() => {
      this.startOffline();
    }, OFFLINE_START_MS);
    this.offlineTimer.unref();

    const login = await cloud.login({
      countryCode: this.config.countryCode ?? 49,
      username,
      password,
      appSchema: this.config.appSchema ?? 'smartlife',
    });
    this.stopOfflineTimer();
    if (this.stopped) {
      return undefined;
    }
    if (!login.success) {
      this.log.error('Login to Tuya Cloud failed (code %s): %s', login.code, cloudHint(login.code) ?? login.msg);
      return loginFailureKind(login.code);
    }
    this.log.info('Logged in to Tuya Cloud.');

    const { devices, homeIds } = await fetchDevices(cloud, log, (name, category, id) => this.wantsModel(name, category, id));
    if (this.stopped) {
      return undefined;
    }
    this.log.info('Found %d device(s). %d cached accessories.', devices.length, this.cached.size);
    if (devices.length === 0) {
      this.log.warn(connectedMessage(0));
    }
    this.checkDeviceSettings(devices);
    this.checkPrice();
    // Devices that already answered without the Tuya Cloud do not know yet what it says about them, and their own values are newer.
    const early = devices.filter(device => this.states.has(device.id) || this.localLatest.has(device.id));
    this.sync(cloud, log, devices);
    for (const device of early) {
      this.applyCloudState(device.id, { online: device.online, status: device.status, name: device.name });
    }

    if (this.timer === undefined && !this.stopped) {
      this.timer = setInterval(() => {
        if (this.skipRefresh()) {
          return;
        }
        this.refresh(cloud, log, homeIds).catch((error: unknown) => {
          this.skippedRefreshes = LIVE_SKIPS;
          this.reportRefreshFailure(describeWithHint(error), log);
        });
      }, REFRESH_INTERVAL_MS);
      this.timer.unref();

      this.mqtt = new TuyaMqtt(cloud, log, update => this.applyLiveUpdate(update));
      this.mqtt.start().catch((error: unknown) => {
        log.warn('Live updates unavailable: %s', describe(error));
      });
    }
    return undefined;
  }

  private stopOfflineTimer(): void {
    if (this.offlineTimer) {
      clearTimeout(this.offlineTimer);
      this.offlineTimer = undefined;
    }
  }

  /** True if a device can have a local connection. Only then a start without the Tuya Cloud makes sense, and only then something is kept for it. */
  private get usesLocal(): boolean {
    return this.config.localConnection === true || (this.config.devices ?? []).some(item => Boolean(item.localIp?.trim() || item.localKey?.trim()));
  }

  private get starts(): StartStore {
    const { accessId, accessKey, username, password } = this.config;
    const bridge = (this.config['_bridge'] as { username?: unknown } | undefined)?.username;
    this.startStore ??= new StartStore(
      join(this.api.user.storagePath(), START_FILE),
      { accessId: accessId ?? '', accessKey: accessKey ?? '', username: username ?? '', password: password ?? '', bridge: typeof bridge === 'string' ? bridge : '' },
      message => {
        this.log.debug('The data for a start without the Tuya Cloud could not be saved: %s', message);
      },
    );
    return this.startStore;
  }

  /**
   * The Tuya Cloud does not answer at the start. Devices with a local connection are opened with what was kept from the last start.
   * Each one becomes active when it has answered itself, so the Home app never sees an old state. Nothing is removed in this phase.
   */
  private startOffline(): void {
    const cloud = this.cloud;
    const log = this.cloudLog;
    if (this.stopped || this.cloudReady || this.kept || !this.usesLocal || !cloud || !log) {
      return;
    }
    const kept = this.starts.read();
    if (!kept) {
      log.debug('Nothing was kept for a start without the Tuya Cloud.');
      return;
    }
    this.kept = kept;
    this.known = new Set(kept.devices.map(device => device.id));
    for (const device of kept.devices) {
      this.waiting.set(device.id, device);
    }
    this.startLocal(kept.devices, log);
    const count = this.localPending.size + this.links.size;
    if (count === 0) {
      log.debug('No device can start without the Tuya Cloud.');
      return;
    }
    this.log.warn('Starting without the Tuya Cloud: %d device(s) with a local connection use the device data of the last start. The others follow when the Tuya Cloud answers.', count);
  }

  /** The first local answer of a device after a start without the Tuya Cloud. It has to tell whether the device is on. */
  private activate(deviceId: string): void {
    const device = this.waiting.get(deviceId);
    const latest = this.localLatest.get(deviceId);
    const cloud = this.cloud;
    const log = this.cloudLog;
    if (!device || !latest || !cloud || !log) {
      return;
    }
    const states = classify(device).capabilities.filter(item => item.kind === 'switch' || item.kind === 'light').map(item => item.code);
    if (!states.every(code => latest.has(code))) {
      return;
    }
    this.waiting.delete(deviceId);
    this.sync(cloud, log, [{ ...device, online: true, status: [...latest.values()] }], this.kept?.devices);
  }

  /** Several changes come together after a start, so they are saved once. */
  private planSave(): void {
    if (this.stopped || this.startSaveTimer || !this.cloudReady) {
      return;
    }
    this.startSaveTimer = setTimeout(() => {
      this.saveStart();
    }, START_SAVE_MS);
    this.startSaveTimer.unref();
  }

  /** Keeps what the next start needs if the Tuya Cloud does not answer then. */
  private saveStart(): void {
    if (this.startSaveTimer) {
      clearTimeout(this.startSaveTimer);
      this.startSaveTimer = undefined;
    }
    if (!this.usesLocal) {
      this.starts.clear();
      return;
    }
    const before = this.kept ?? this.starts.read();
    const ids = new Set(this.listed.map(device => device.id));
    const newer = <T>(old: Map<string, T> | undefined, now: Iterable<[string, T]>): Map<string, T> => new Map([...(old ?? []), ...now].filter(([id]) => ids.has(id)));
    this.kept = {
      // Tuya sometimes does not give the schema of a device. The one from before is better than none.
      devices: this.listed.flatMap(device => (device.schemaMissing ? (before?.devices.filter(item => item.id === device.id) ?? []) : [device])),
      dpIds: newer(before?.dpIds, this.tuyaDpIds),
      keys: newer(before?.keys, [...this.cloudKeys].map(([id, item]) => [id, item.key])),
    };
    this.starts.write(this.kept);
  }

  private applyLiveUpdate(update: MqttUpdate): void {
    if (update.renamed) {
      this.applyRename(update);
      return;
    }
    if (update.online !== undefined) {
      this.cloudOnline.set(update.deviceId, update.online);
    }
    if (this.newer) {
      const entry = this.newer.get(update.deviceId) ?? { online: undefined, status: new Map<string, DeviceStatus>() };
      entry.online = update.online ?? entry.online;
      for (const item of update.status ?? []) {
        entry.status.set(item.code, item);
      }
      this.newer.set(update.deviceId, entry);
    }
    this.applyStatus(update.deviceId, update.status, update.online);
  }

  private applyStatus(deviceId: string, status: DeviceStatus[] | undefined, online: boolean | undefined): void {
    if (this.stopped) return;
    const handler = this.handlers.get(deviceId);
    const outlet = this.matter.get(deviceId);
    const previous = this.states.get(deviceId);
    const appliance = this.appliances.get(deviceId);
    // An outlet that Matter is just registering is not there yet. Its state is kept and handed over afterwards.
    if (!previous) {
      return;
    }
    const merged = new Map(previous.status.map(item => [item.code, item]));
    for (const item of status ?? []) {
      merged.set(item.code, item);
    }
    // A device that answers in the local network can be reached, also if the Tuya Cloud calls it offline.
    const reachable = this.links.get(deviceId)?.connected === true || (online ?? previous.online);
    const state: DeviceState = { online: reachable, status: [...merged.values()] };
    this.states.set(deviceId, state);
    this.countEnergy(deviceId, state);
    appliance?.update(state);
    handler?.update(state);
    this.pushMatter(outlet, state);
  }

  private applyLocal(deviceId: string, incoming: DeviceStatus[]): void {
    if (this.stopped) return;
    this.localReports.record(deviceId, incoming.map(item => item.code), Date.now());
    const latest = this.localLatest.get(deviceId) ?? new Map<string, DeviceStatus>();
    const changed = incoming.filter(item => latest.get(item.code)?.value !== item.value);
    if (changed.length === 0) {
      return;
    }
    for (const item of incoming) {
      latest.set(item.code, item);
    }
    this.localLatest.set(deviceId, latest);
    if (this.waiting.has(deviceId)) {
      this.activate(deviceId);
      return;
    }
    this.applyStatus(deviceId, changed, undefined);
  }

  /** The local connection has ended: from now on it counts what the Tuya Cloud says. The next local report is taken over completely, also if its values are the same. */
  private localEnded(deviceId: string): void {
    this.localLatest.delete(deviceId);
    this.applyStatus(deviceId, undefined, this.cloudOnline.get(deviceId));
  }

  /** Puts live messages that arrived in the meantime on top of an answer of the Tuya Cloud. */
  private withNewer(deviceId: string, state: DeviceState): DeviceState {
    const entry = this.newer?.get(deviceId);
    return entry ? { ...state, online: entry.online ?? state.online, status: overlayStatus(state.status, entry.status) } : state;
  }

  private withLocal(deviceId: string, state: DeviceState): DeviceState {
    const latest = this.localLatest.get(deviceId);
    if (!latest || this.links.get(deviceId)?.connected !== true) {
      return state;
    }
    return { ...state, online: true, status: overlayStatus(state.status, latest) };
  }

  private startLocal(devices: TuyaDevice[], log: Log): void {
    for (const device of devices) {
      if (this.links.has(device.id) || this.localPending.has(device.id) || this.localSkipped.has(device.id)) {
        continue;
      }
      const entry = findSetting(this.config.devices, device.name, device.id) as (DeviceSetting & LocalSetting) | undefined;
      const plan = planLocal({ entry, everyDevice: this.config.localConnection === true, linkable: this.canLinkLocally(device), keyValid: localKeyValid });
      switch (plan.kind) {
        case 'none':
          break;
        case 'cloud-key':
          if (this.cloudReady) {
            this.localPending.add(device.id);
            this.readKeyFromCloud(device, plan.ip, log);
          } else {
            this.useKeptKey(device, plan.ip, log);
          }
          break;
        case 'invalid-key':
          this.localSkipped.add(device.id);
          this.log.warn('%s: the local connection needs a local key with 16 characters. The device stays on the cloud.', device.name);
          break;
        case 'link':
          this.localPending.add(device.id);
          this.connectLocal(device, plan.ip, plan.key, log);
          break;
      }
    }
  }

  /** Without the Tuya Cloud: the key from the last start. If the device has a new one, it is read as soon as the Tuya Cloud answers. */
  private useKeptKey(device: TuyaDevice, ip: string | undefined, log: Log): void {
    const key = this.kept?.keys.get(device.id);
    if (key === undefined || !localKeyValid(key)) {
      return;
    }
    this.localPending.add(device.id);
    this.cloudKeys.set(device.id, { device, ip, key, checkedAt: 0 });
    this.connectLocal(device, ip, key, log);
  }

  /** With an IP address the connection starts at once, without one the plugin first looks for the device in the network. */
  private connectLocal(device: TuyaDevice, ip: string | undefined, key: string, log: Log): void {
    if (ip) {
      this.beginLink(device, ip, key, log);
    } else {
      this.findAndLink(device, key, log);
    }
  }

  /** The setting "local connection for all devices" covers switches and outlets. Sensors and other devices are not switched locally. */
  private canLinkLocally(device: TuyaDevice): boolean {
    const kind = classify(device).kind;
    return kind === 'outlet' || kind === 'switch';
  }

  /** An entry has an IP address but no local key: read the key from the Tuya Cloud. The key is never logged. */
  private readKeyFromCloud(device: TuyaDevice, ip: string | undefined, log: Log): void {
    const cloud = this.cloud;
    if (!cloud) {
      this.localPending.delete(device.id);
      return;
    }
    fetchLocalKey(cloud, device.id)
      .then(key => {
        this.clearKeyRetry(device.id);
        if (this.stopped || !this.known.has(device.id)) {
          this.localPending.delete(device.id);
          return;
        }
        if (key === undefined) {
          this.localPending.delete(device.id);
          this.localSkipped.add(device.id);
          this.log.warn('%s: the Tuya Cloud did not return a usable local key. Enter the local key in the settings. The device stays on the cloud.', device.name);
          return;
        }
        this.log.info('%s: local key read from the Tuya Cloud.', device.name);
        this.keyWarned.delete(device.id);
        this.cloudKeys.set(device.id, { device, ip, key, checkedAt: Date.now() });
        this.planSave();
        this.connectLocal(device, ip, key, log);
      })
      .catch((error: unknown) => {
        this.localPending.delete(device.id);
        if (this.stopped || !this.known.has(device.id)) {
          return;
        }
        this.scheduleKeyRetry(device, ip, log);
        if (this.keyWarned.has(device.id)) {
          log.debug('%s: the local key could not be read from the Tuya Cloud: %s', device.name, describe(error));
          return;
        }
        this.keyWarned.add(device.id);
        this.log.warn('%s: the local key could not be read from the Tuya Cloud: %s. Retrying in one minute.', device.name, describe(error));
      });
  }

  private clearKeyRetry(deviceId: string): void {
    const timer = this.keyRetryTimers.get(deviceId);
    if (timer) {
      clearTimeout(timer);
      this.keyRetryTimers.delete(deviceId);
    }
  }

  /** Schedules a retry after a temporary Tuya Cloud failure, without waiting for another device sync. */
  private scheduleKeyRetry(device: TuyaDevice, ip: string | undefined, log: Log): void {
    if (this.stopped || !this.known.has(device.id) || this.keyRetryTimers.has(device.id)) {
      return;
    }
    const timer = setTimeout(() => {
      this.keyRetryTimers.delete(device.id);
      if (this.stopped || this.links.has(device.id) || this.localPending.has(device.id) || this.localSkipped.has(device.id)) {
        return;
      }
      this.localPending.add(device.id);
      this.readKeyFromCloud(device, ip, log);
    }, LOCAL_KEY_RETRY_MS);
    timer.unref();
    this.keyRetryTimers.set(device.id, timer);
  }

  /** A connection with a key from the Tuya Cloud keeps failing: the device may have a new key. Read it again and rebuild the connection if it changed. */
  private recheckKey(deviceId: string, log: Log): void {
    const known = this.cloudKeys.get(deviceId);
    const link = this.links.get(deviceId);
    const cloud = this.cloud;
    if (!known || !link || !cloud || !shouldRecheckKey(link.failedAttempts, link.connected, known.checkedAt, Date.now())) {
      return;
    }
    known.checkedAt = Date.now();
    const device = known.device;
    fetchLocalKey(cloud, device.id)
      .then(key => {
        if (this.stopped || !this.known.has(device.id) || key === undefined || key === known.key || this.links.get(device.id) !== link) {
          return;
        }
        this.log.info('%s: the Tuya Cloud has a new local key. The local connection is built again.', device.name);
        link.stop();
        this.links.delete(device.id);
        this.localLatest.delete(device.id);
        this.localPending.add(device.id);
        this.cloudKeys.set(device.id, { device, ip: known.ip, key, checkedAt: Date.now() });
        this.planSave();
        this.connectLocal(device, known.ip, key, log);
      })
      .catch((error: unknown) => {
        log.debug('%s: the local key could not be checked again: %s', device.name, describe(error));
      });
  }

  /** Without an IP address in the settings: listen for the announcement of the device in the network. */
  private findAndLink(device: TuyaDevice, key: string, log: Log): void {
    if (!this.discovery) {
      this.discovery = new Discovery(log);
      this.discovery.onMoved((id, ip) => {
        if (this.stopped || !this.foundInNetwork.has(id)) {
          return true;
        }
        return this.links.get(id)?.moveTo(ip) ?? false;
      });
      this.discovery.start();
    }
    const own = findSetting(this.config.devices, device.name, device.id) as (DeviceSetting & LocalSetting) | undefined;
    const everyDevice = this.config.localConnection === true && !own?.localKey?.trim();
    if (!everyDevice) {
      this.log.info('%s: no IP address in the settings. Looking for the device in the network.', device.name);
    }
    this.discoveryWatches.get(device.id)?.();
    this.discoveryWatches.delete(device.id);
    const previousHint = this.discoveryHints.get(device.id);
    if (previousHint) {
      clearTimeout(previousHint);
      this.discoveryHints.delete(device.id);
    }
    const hint = setTimeout(() => {
      this.discoveryHints.delete(device.id);
      // With "local connection for all devices" a device that does not answer is normal (for example one that is switched off), so only the debug log says it.
      if (everyDevice) {
        log.debug('%s: not found in the network yet.', device.name);
        return;
      }
      this.log.warn('%s: not found in the network yet. Is Homebridge in the same network as the device? You can enter the IP address of the device in the settings instead.', device.name);
    }, DISCOVERY_WARNING_MS);
    hint.unref();
    this.discoveryHints.set(device.id, hint);
    let resolved = false;
    const unwatch = this.discovery.watch(device.id, ip => {
      resolved = true;
      this.discoveryWatches.delete(device.id);
      const pendingHint = this.discoveryHints.get(device.id);
      if (pendingHint) {
        clearTimeout(pendingHint);
        this.discoveryHints.delete(device.id);
      }
      if (this.stopped || !this.known.has(device.id)) {
        return;
      }
      this.log.info('%s: found in the network at %s.', device.name, ip);
      this.foundInNetwork.add(device.id);
      this.beginLink(device, ip, key, log);
    });
    if (!resolved) {
      this.discoveryWatches.set(device.id, unwatch);
    }
  }

  /** Asks Tuya for the data point numbers of the device and opens the local connection. */
  private beginLink(device: TuyaDevice, ip: string, key: string, log: Log): void {
    if (this.stopped || !this.known.has(device.id)) return;
    const cloud = this.cloud;
    const none = this.kept?.dpIds.get(device.id) ?? new Map<string, number>();
    const lookup = cloud && this.cloudReady
      ? fetchDpIds(cloud, device.id)
          .then(ids => {
            if (ids.size > 0) {
              this.tuyaDpIds.set(device.id, ids);
              this.planSave();
            }
            return ids;
          })
          .catch((error: unknown) => {
            log.debug('%s: the data point numbers could not be read: %s', device.name, describe(error));
            return none;
          })
      : Promise.resolve(none);
    lookup
      .then(fromTuya => {
        if (this.stopped || !this.known.has(device.id) || this.links.has(device.id)) {
          return;
        }
        const names = localCodes(device.schema);
        if (fromTuya.size === 0) {
          this.log.info('%s: Tuya did not tell the data point numbers. The usual numbers of outlets are used.', device.name);
        }
        const resolved = resolveDpIds(names, fromTuya);
        this.dpIds.set(device.id, resolved);
        const codes = dpCodes(names, fromTuya);
        log.debug('%s: %d data point(s) known for the local connection', device.name, codes.size);
        const options = {
          deviceId: device.id,
          name: device.name,
          ip,
          key,
          measure: measureIds(resolved),
          known: this.protocols.get(device.id),
          onFound: (found: FoundProtocol) => {
            this.protocols.set(device.id, found);
          },
          onEnd: () => {
            this.localEnded(device.id);
          },
        };
        const link = new LocalLink(options, log, dps => {
          this.applyLocal(device.id, toStatus(dps, codes));
        });
        this.links.set(device.id, link);
        this.localPending.delete(device.id);
        link.start();
      })
      .catch((error: unknown) => {
        this.localPending.delete(device.id);
        this.log.warn('%s: the local connection could not be started: %s', device.name, describe(error));
      });
  }

  private get protocols(): ProtocolStore {
    this.protocolStore ??= new ProtocolStore(join(this.api.user.storagePath(), PROTOCOL_FILE), message => {
      this.log.debug('The protocols of the local devices could not be saved: %s', message);
    });
    return this.protocolStore;
  }

  /** Waits until the device reports the new value after a local command. */
  private async confirmLocal(deviceId: string, code: string, value: string | number | boolean, since: number): Promise<boolean> {
    const deadline = Date.now() + LOCAL_CONFIRM_MS;
    while (Date.now() < deadline) {
      const link = this.links.get(deviceId);
      const seen = this.localLatest.get(deviceId)?.get(code)?.value;
      if (link && this.localReports.reportedSince(deviceId, code, since) && seen === value) {
        return true;
      }
      await sleep(LOCAL_CONFIRM_STEP_MS);
    }
    return false;
  }

  /** Sends a command over the local connection. Returns false if the cloud has to be used. */
  private async switchLocally(device: TuyaDevice, code: string, value: string | number | boolean): Promise<boolean> {
    const link = this.links.get(device.id);
    const id = this.dpIds.get(device.id)?.get(code);
    if (!link?.connected || id === undefined || typeof value === 'string' || Date.now() < (this.localSwitchOff.get(device.id) ?? 0)) {
      return false;
    }
    const since = Date.now();
    if (!link.setDps({ [String(id)]: value })) {
      return false;
    }
    if (await this.confirmLocal(device.id, code, value, since)) {
      this.localSwitchFailures.delete(device.id);
      return true;
    }
    const failures = (this.localSwitchFailures.get(device.id) ?? 0) + 1;
    this.localSwitchFailures.set(device.id, failures);
    if (failures >= LOCAL_SWITCH_LIMIT) {
      this.localSwitchOff.set(device.id, Date.now() + LOCAL_SWITCH_PAUSE_MS);
      this.log.warn('%s: the device did not confirm %d local commands in a row. The cloud is used for switching for the next %d minutes.', device.name, failures, LOCAL_SWITCH_PAUSE_MS / 60_000);
    } else {
      this.log.debug('%s: the device did not confirm the local command. The cloud is used for this one.', device.name);
    }
    return false;
  }

  /** Command of a valve. A pump with a preset run time has to know the run time before it is switched on. */
  private async valveCommand(device: TuyaDevice, code: string, value: string | number | boolean): Promise<boolean> {
    if (value === true && this.valveIds.has(device.id)) {
      await this.presetRunTime(device, code);
    }
    return this.switchLocally(device, code, value);
  }

  /** Writes the duration of the valve into the run time of the device (for example Duration), if the device has one that is not a countdown. */
  private async presetRunTime(device: TuyaDevice, code: string): Promise<void> {
    const cloud = this.cloud;
    const countdown = countdownFor(device.schema, code);
    if (!cloud || !countdown || countdown.code.startsWith('countdown')) {
      return;
    }
    if (!this.cloudReady) {
      this.log.warn('%s: the run time of the device cannot be set without the Tuya Cloud. The device keeps the one it has. The plugin turns it off when the timer in the Home app ends.', device.name);
      return;
    }
    const stored: unknown = this.cached.get(this.api.hap.uuid.generate(device.id))?.context[`valveDuration:${code}`];
    const seconds = typeof stored === 'number' ? clampDuration(stored) : VALVE_DEFAULT_SECONDS;
    const value = countdownValue(countdown, Math.min(seconds, countdown.max * countdown.unitSeconds));
    if (value === undefined) {
      return;
    }
    try {
      await issueProperty(cloud, device.id, countdown.code, value).catch(() => sendCommands(cloud, device.id, [{ code: countdown.code, value }]));
      this.log.info('%s: run time of the device (%s) set to %d seconds.', device.name, countdown.code, value * countdown.unitSeconds);
    } catch (error) {
      const longest = countdown.max * countdown.unitSeconds;
      this.log.warn('%s', runTimeFailureMessage(device.name, countdown.code, describe(error), longest, seconds));
    }
  }

  /** The duration in the Home app starts at one minute and ends where the device ends, for example at 30 minutes for a pump with a Duration of 1800 seconds. */
  private limitDuration(accessory: PlatformAccessory, device: TuyaDevice, log: Log): void {
    for (const service of accessory.services) {
      if (service.UUID !== this.Service.Valve.UUID || service.subtype === undefined) {
        continue;
      }
      const countdown = countdownFor(device.schema, service.subtype);
      const deviceMax = countdown ? countdown.max * countdown.unitSeconds : VALVE_MAX_SECONDS;
      const maxValue = Math.max(VALVE_MIN_SECONDS, Math.min(VALVE_MAX_SECONDS, deviceMax));
      service.getCharacteristic(this.Characteristic.SetDuration).setProps({ minValue: VALVE_MIN_SECONDS, maxValue, minStep: VALVE_MIN_SECONDS });
      const stored: unknown = accessory.context[`valveDuration:${service.subtype}`];
      if (typeof stored === 'number' && limitStoredDuration(stored, maxValue) !== stored) {
        accessory.context[`valveDuration:${service.subtype}`] = maxValue;
        log.debug('%s: the stored duration of %d seconds is cut to %d seconds.', device.name, stored, maxValue);
      }
      log.debug('%s: the duration in the Home app is %d to %d seconds.', device.name, VALVE_MIN_SECONDS, maxValue);
    }
  }

  /** Only a device that is shown as a valve needs its thing model, to find the run time of a pump. */
  private wantsModel(name: string, category: string, id: string): boolean {
    return wantsValve(findSetting(this.config.devices, name, id)?.shownAs, category);
  }

  /** Closes the local connection of devices that are no longer in the Tuya account. */
  private stopRemovedLinks(devices: TuyaDevice[]): void {
    const current = new Set(devices.map(device => device.id));
    const tracked = new Set([
      ...this.links.keys(),
      ...this.keyRetryTimers.keys(),
      ...this.localPending,
      ...this.localSkipped,
      ...this.cloudKeys.keys(),
      ...this.keyWarned,
      ...this.localLatest.keys(),
      ...this.dpIds.keys(),
      ...this.localSwitchFailures.keys(),
      ...this.localSwitchOff.keys(),
    ]);
    for (const id of [...this.cloudOnline.keys()]) {
      if (!current.has(id)) this.cloudOnline.delete(id);
    }
    for (const id of tracked) {
      if (!current.has(id)) this.localReports.forget(id);
    }
    for (const [id, link] of [...this.links]) {
      if (!current.has(id)) {
        link.stop();
        this.protocols.forget(id);
        this.links.delete(id);
        this.localLatest.delete(id);
        this.dpIds.delete(id);
        this.cloudKeys.delete(id);
        this.keyWarned.delete(id);
      }
    }
    for (const [id, { counter }] of [...this.counters]) {
      if (!current.has(id)) {
        counter.stop();
        this.counters.delete(id);
      }
    }
    for (const id of [...this.foundInNetwork]) {
      if (!current.has(id)) this.foundInNetwork.delete(id);
    }
    for (const id of this.keyRetryTimers.keys()) {
      if (!current.has(id)) {
        this.clearKeyRetry(id);
      }
    }
    const removed = (id: string): boolean => !current.has(id);
    for (const id of [...this.localPending]) {
      if (removed(id)) this.localPending.delete(id);
    }
    for (const id of [...this.localSkipped]) {
      if (removed(id)) this.localSkipped.delete(id);
    }
    for (const id of [...this.cloudKeys.keys()]) {
      if (removed(id)) this.cloudKeys.delete(id);
    }
    for (const id of [...this.keyWarned]) {
      if (removed(id)) this.keyWarned.delete(id);
    }
    for (const id of [...this.localLatest.keys()]) {
      if (removed(id)) this.localLatest.delete(id);
    }
    for (const id of [...this.dpIds.keys()]) {
      if (removed(id)) this.dpIds.delete(id);
    }
    for (const id of [...this.localSwitchFailures.keys()]) {
      if (removed(id)) this.localSwitchFailures.delete(id);
    }
    for (const id of [...this.localSwitchOff.keys()]) {
      if (removed(id)) this.localSwitchOff.delete(id);
    }
    for (const [id, unwatch] of this.discoveryWatches) {
      if (!current.has(id)) {
        unwatch();
        this.discoveryWatches.delete(id);
        const hint = this.discoveryHints.get(id);
        if (hint) {
          clearTimeout(hint);
          this.discoveryHints.delete(id);
        }
      }
    }
    this.discovery?.forgetMissing(current);
  }

  private applyRename(update: MqttUpdate): void {
    const handler = this.handlers.get(update.deviceId);
    if (update.name !== undefined) {
      this.appliances.get(update.deviceId)?.rename(update.name);
    }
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
    if (this.stopped) return;
    const cloud = this.cloud;
    const log = this.cloudLog;
    if (!cloud || !log || this.refreshing) {
      return;
    }
    this.refreshing = true;
    fetchDevices(cloud, log, (name, category, id) => this.wantsModel(name, category, id))
      .then(({ devices }) => {
        if (!this.stopped) this.sync(cloud, log, devices);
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

  /**
   * Creates and removes accessories so that they match the device list.
   * With `all`, `devices` is only a part of this list, after a start without the Tuya Cloud. Then nothing is removed.
   */
  private sync(cloud: TuyaApi, log: Log, devices: TuyaDevice[], all?: TuyaDevice[]): void {
    if (this.stopped) return;
    const seen = new Set<string>();
    const added: PlatformAccessory[] = [];
    const matterBatch: MatterOutlet[] = [];
    const partial = all !== undefined;
    const first = !this.synced && !partial;
    this.synced ||= !partial;
    const placement = this.placeOutlets(all ?? devices);
    const unknownTypes = new Set<string>();

    if (devices.length > 0 && !partial) {
      this.known = new Set(devices.map(device => device.id));
      this.cloudReady = true;
      this.waiting.clear();
      this.listed = devices;
      this.planSave();
    }

    for (const device of devices) {
      this.cloudOnline.set(device.id, device.online && !partial);
      const uuid = this.api.hap.uuid.generate(device.id);
      this.keepAppliance(device, seen);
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
      if (device.schemaMissing) {
        // Without the schema the type is not known. The accessory keeps its place in the Home app until the schema can be read.
        seen.add(uuid);
        unknownTypes.add(device.id);
        if (this.schemaWarned.has(device.id)) {
          log.debug('%s: Tuya still does not give the schema of this device (%s).', device.name, device.schemaMissing);
        } else {
          this.schemaWarned.add(device.id);
          this.log.warn('%s: Tuya did not give the schema of this device (%s). It stays as it is and is read again later.', device.name, device.schemaMissing);
        }
        continue;
      }
      const result = classify(device);
      const detected = result.kind === 'unsupported' || result.kind === 'switch' ? classifyExtra(device) : undefined;
      const extra = this.config.experimentalDevices === true ? detected : undefined;
      if (detected && !extra) {
        this.log.info('%s: looks like a %s. It is not shown as one yet. Turn on "Experimental device types" in the plugin settings to try it.', device.name, detected.kind);
      }
      const valve = extra === undefined && result.kind === 'switch' && wantsValve(findSetting(this.config.devices, device.name, device.id)?.shownAs, device.category);
      if (valve) {
        this.valveIds.add(device.id);
      }
      let label: string = result.kind;
      if (extra) {
        label = extra.kind;
      } else if (valve) {
        label = 'valve';
      }
      this.log.info('%s: %s', device.name, label);
      log.debug('%s: capabilities: %s', device.name, summarize(result));
      if (result.unhandled.length > 0) {
        log.debug('%s: not handled yet: %s', device.name, result.unhandled.join(', '));
      }

      this.addAppliance(device, result, extra === undefined && !valve && (result.kind === 'outlet' || result.kind === 'switch'), log, seen, added);
      this.addCounter(device, result);
      const place = placement.get(device.id);
      if (result.kind === 'outlet' && place?.matter === true) {
        const outlet = this.matter.create(cloud, log, device, result);
        if (outlet) {
          outlet.localActive = (): boolean => this.links.get(device.id)?.connected === true;
          outlet.localCommand = (code, value) => this.switchLocally(device, code, value);
          if (place.carriedOver) {
            this.warnCarriedOver(device, all ?? devices);
          }
          this.states.set(device.id, { online: device.online, status: device.status });
          matterBatch.push(outlet);
          continue;
        }
      }

      seen.add(uuid);
      if (extra === undefined && !EXPOSED_KINDS.includes(result.kind)) {
        if (result.kind === 'unsupported') {
          this.log.warn('%s: this device type is not supported yet. To get it supported, open a "Device not detected correctly" issue on GitHub and attach the diagnostic JSON (plugin settings > Check connection and load devices > Download diagnostic JSON).', device.name);
        } else {
          this.log.warn('%s: %s devices are not available in HomeKit yet.', device.name, result.kind);
        }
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
      const accessoryDevice = valve ? { ...device, schema: withoutPresetRunTime(device.schema) } : device;
      const handler = extra
        ? new ExtraAccessory(this.api, cloud, log, accessory, device, extra)
        : new DeviceAccessory(this.api, cloud, log, accessory, accessoryDevice, result, valve);
      handler.localCommand = (code, value) => this.valveCommand(device, code, value);
      handler.rename(device.name);
      if (valve) {
        this.limitDuration(accessory, device, log);
      }
      this.handlers.set(device.id, handler);
    }

    if (!partial) {
      this.startLocal(devices.filter(device => !device.schemaMissing), log);
    }
    if (devices.length > 0 && !partial) {
      this.planSchemaRetry(unknownTypes.size > 0);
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

    if (partial) {
      this.addToMatter(matterBatch, log);
      return;
    }

    const before = new Map(matterBatch.map(outlet => [outlet.id, this.states.get(outlet.id)]));
    this.matter
      .sync(matterBatch, new Set(devices.map(device => device.id)), log, unknownTypes)
      .then(removed => {
        for (const id of removed) {
          this.states.delete(id);
        }
        for (const [id, old] of before) {
          const state = this.states.get(id);
          if (state && state !== old) {
            this.pushMatter(this.matter.get(id), state);
          }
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
        const watched = accessory.context[APPLIANCE_OF];
        if (typeof watched === 'string') {
          this.appliances.get(watched)?.dispose();
          this.appliances.delete(watched);
        }
        const deviceId = accessory.context['deviceId'];
        if (typeof deviceId === 'string') {
          this.handlers.get(deviceId)?.dispose();
          this.handlers.delete(deviceId);
          this.states.delete(deviceId);
        }
      }
      this.log.info('Removed %d accessory(ies) that no longer exist in the Tuya account, moved to Matter or were turned off in the settings.', stale.length);
    }
  }

  /** Outlets that became active without the Tuya Cloud. What they report while Matter registers them is applied afterwards. */
  private addToMatter(batch: MatterOutlet[], log: Log): void {
    this.matter
      .add(batch, log)
      .then(() => {
        for (const outlet of batch) {
          this.applyStatus(outlet.id, [...(this.localLatest.get(outlet.id)?.values() ?? [])], this.cloudOnline.get(outlet.id));
        }
      })
      .catch((error: unknown) => {
        this.log.warn('Matter setup failed: %s', describe(error));
      });
  }

  /** A missing schema is read again after 2 minutes, then after 4, 8 and so on, at most every 6 hours, so a device that never has one costs few requests. */
  private planSchemaRetry(missing: boolean): void {
    if (!missing) {
      this.schemaRetryAt = undefined;
      this.schemaRetries = 0;
      return;
    }
    this.schemaRetryAt = Date.now() + Math.min(SCHEMA_RETRY_MAX_MS, REFRESH_INTERVAL_MS * 2 ** this.schemaRetries);
    this.schemaRetries += 1;
  }

  /** True if this status update can be left out because live updates arrive without a gap. */
  private skipRefresh(): boolean {
    const schemaDue = this.schemaRetryAt !== undefined && Date.now() >= this.schemaRetryAt;
    if (schemaDue || this.mqtt?.live !== true || this.skippedRefreshes >= LIVE_SKIPS) {
      this.skippedRefreshes = 0;
      return false;
    }
    this.skippedRefreshes += 1;
    return true;
  }

  /** What the Tuya Cloud says about a device. Fresh local values win. */
  private applyCloudState(id: string, answer: DeviceState): void {
    const cloudState = this.withNewer(id, answer);
    this.cloudOnline.set(id, cloudState.online);
    const handler = this.handlers.get(id);
    const outlet = this.matter.get(id);
    const appliance = this.appliances.get(id);
    // Without a state, the device is not shown at all. An outlet that Matter is just registering gets its state afterwards.
    if (!this.states.has(id)) {
      return;
    }
    const state = this.withLocal(id, cloudState);
    this.states.set(id, state);
    this.countEnergy(id, state);
    if (state.name !== undefined) {
      handler?.rename(state.name);
      if (outlet) {
        this.renameOutlet(outlet, state.name);
      }
      appliance?.rename(state.name);
    }
    appliance?.update(state);
    handler?.update(state);
    this.pushMatter(outlet, state);
  }

  /** Without a pause, an outage or a used-up quota would fill the log with the same line every two minutes. */
  private reportRefreshFailure(text: string, log: Log): void {
    const last = this.refreshFailure;
    if (last?.text === text && Date.now() - last.at < FAILURE_REPEAT_MS) {
      log.debug('Status update failed again: %s', text);
      return;
    }
    this.refreshFailure = { text, at: Date.now() };
    log.warn('Status update failed: %s', text);
  }

  /** Reads the status of all devices. If Tuya refuses, a home may have been deleted: then the list of homes is read again. */
  private async readStatuses(cloud: TuyaApi, homeIds: string[]): Promise<Map<string, DeviceState>> {
    try {
      return await fetchStatuses(cloud, homeIds, this.states);
    } catch (error) {
      if (errorKind(error) === 'temporary') {
        throw error;
      }
      const homes = await listHomeIds(cloud);
      if (homes.length === homeIds.length && homes.every(id => homeIds.includes(id))) {
        throw error;
      }
      homeIds.splice(0, homeIds.length, ...homes);
      return await fetchStatuses(cloud, homeIds, this.states);
    }
  }

  private async refresh(cloud: TuyaApi, log: Log, homeIds: string[]): Promise<void> {
    if (this.refreshing) {
      return;
    }
    this.refreshing = true;
    try {
      const caughtUp = this.mqtt?.catchUp();
      this.newer = new Map();
      const states = await this.readStatuses(cloud, homeIds);
      if (this.stopped) return;
      caughtUp?.();
      if (this.refreshFailure) {
        this.refreshFailure = undefined;
        log.info('Status updates work again.');
      }
      for (const id of this.cloudKeys.keys()) {
        this.recheckKey(id, log);
      }
      const added = [...states.keys()].some(id => !this.known.has(id));
      const removed = states.size > 0 && [...this.known].some(id => !states.has(id));
      const schemaDue = this.schemaRetryAt !== undefined && Date.now() >= this.schemaRetryAt;
      if (added || removed || schemaDue) {
        log.debug(schemaDue ? 'A device has no schema yet. Reading the devices again.' : 'The device list changed. Reading the devices again.');
        const { devices } = await fetchDevices(cloud, log, (name, category, id) => this.wantsModel(name, category, id));
        if (this.stopped) return;
        this.sync(cloud, log, devices);
      }
      for (const [id, answer] of states) {
        this.applyCloudState(id, answer);
      }
    } finally {
      this.newer = undefined;
      this.refreshing = false;
    }
  }
}
