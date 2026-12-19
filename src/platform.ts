import type {
  API,
  Characteristic,
  DynamicPlatformPlugin,
  Logging,
  PlatformAccessory,
  PlatformConfig,
  Service,
} from 'homebridge';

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

  private async start(): Promise<void> {
    this.log.info('Tuya Auto started with %d cached accessories.', this.cached.size);
  }
}
