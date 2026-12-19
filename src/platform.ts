import type {
  API,
  Characteristic,
  DynamicPlatformPlugin,
  Logging,
  PlatformAccessory,
  PlatformConfig,
  Service,
} from 'homebridge';
import { classify, summarize } from './engine/classify.js';
import { LOGIN_HINTS, TuyaApi } from './tuya/api.js';
import type { Log } from './tuya/api.js';
import { fetchDevices } from './tuya/devices.js';

const DEFAULT_ENDPOINT = 'https://openapi.tuyaeu.com';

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

    const devices = await fetchDevices(cloud, log);
    this.log.info('Found %d device(s). %d cached accessories.', devices.length, this.cached.size);

    for (const device of devices) {
      const result = classify(device);
      this.log.info('%s: %s [%s]', device.name, result.kind, summarize(result));
      if (result.unhandled.length > 0) {
        log.debug('%s: not handled yet: %s', device.name, result.unhandled.join(', '));
      }
    }
  }
}
