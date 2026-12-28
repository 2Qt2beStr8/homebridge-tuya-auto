import { join } from 'node:path';
import { HomebridgePluginUiServer, RequestError } from '@homebridge/plugin-ui-utils';
import { buildDeviceDiagnosticReport } from '../dist/diagnostics.js';
import { ENERGY_FILE, energyOverview } from '../dist/energy-store.js';
import { readLanguage } from '../dist/language.js';
import { RUN_FILE, runOverview } from '../dist/run-store.js';
import { priceHint, readPrice } from '../dist/run-text.js';
import { TuyaApi } from '../dist/tuya/api.js';
import { TuyaCloudError, fetchDevices } from '../dist/tuya/devices.js';
import { cloudFailureMessage, connectedMessage } from '../dist/ui-message.js';

const quietLog = {
  info() {},
  warn() {},
  error() {},
  debug() {},
};

/** The message in the language of the settings page. */
const say = (language, en, de) => (language === 'de' ? de : en);

function readConfig(value, language) {
  if (!value || typeof value !== 'object') {
    throw new RequestError(say(language, 'Plugin settings are missing.', 'Die Plugin-Einstellungen fehlen.'), { status: 400 });
  }
  const config = value;
  if (typeof config.accessId !== 'string' || !config.accessId
    || typeof config.accessKey !== 'string' || !config.accessKey
    || typeof config.username !== 'string' || !config.username
    || typeof config.password !== 'string' || !config.password) {
    throw new RequestError(say(language, 'Complete the Tuya Cloud and app account settings first.', 'Zuerst die Angaben zur Tuya Cloud und zum App-Konto ausfüllen.'), { status: 400 });
  }
  return config;
}

class TuyaAutoUiServer extends HomebridgePluginUiServer {
  constructor() {
    super();
    this.session = undefined;
    this.onRequest('/devices', this.listDevices.bind(this));
    this.onRequest('/diagnostic', this.exportDiagnostic.bind(this));
    this.onRequest('/runs', this.listRuns.bind(this));
    this.onRequest('/energy', this.listEnergy.bind(this));
    this.ready();
  }

  /** The last runs of the watched appliances. They come from a file of the plugin, not from the Tuya Cloud. */
  async listRuns(payload) {
    const folder = this.homebridgeStoragePath;
    return { devices: folder ? runOverview(join(folder, RUN_FILE), readPrice(payload?.price, payload?.currency), readLanguage(payload?.language)) : [] };
  }

  /** The energy of the outlets by day and month, from a file of the plugin. */
  async listEnergy(payload) {
    const folder = this.homebridgeStoragePath;
    const price = readPrice(payload?.price, payload?.currency);
    const language = readLanguage(payload?.language);
    const overview = folder ? energyOverview(join(folder, ENERGY_FILE), price, Date.now(), language) : { devices: [], total: [], others: [] };
    return { ...overview, hint: priceHint(price, language) };
  }

  async connect(configValue, language) {
    const config = readConfig(configValue, language);
    const api = new TuyaApi({
      endpoint: typeof config.endpoint === 'string' ? config.endpoint : 'https://openapi.tuyaeu.com',
      accessId: config.accessId,
      accessKey: config.accessKey,
    }, quietLog);
    const login = await api.login({
      countryCode: typeof config.countryCode === 'number' ? config.countryCode : 49,
      username: config.username,
      password: config.password,
      appSchema: config.appSchema === 'tuyaSmart' ? 'tuyaSmart' : 'smartlife',
    });
    if (!login.success) {
      throw new RequestError(cloudFailureMessage('login', login.code, language), { status: login.code === -1 ? 502 : 401 });
    }
    const result = await fetchDevices(api, quietLog, () => false);
    this.session = { api, devices: result.devices };
    return result.devices;
  }

  async listDevices(payload) {
    const language = readLanguage(payload?.language);
    try {
      const devices = await this.connect(payload?.config, language);
      return {
        message: connectedMessage(devices.length, language),
        devices: devices.map(device => ({
          id: device.id,
          name: device.name,
          category: device.category,
          product: device.productName,
        })),
      };
    } catch (error) {
      if (error instanceof RequestError) throw error;
      if (error instanceof TuyaCloudError) {
        throw new RequestError(cloudFailureMessage('devices', error.code, language), { status: 502 });
      }
      throw new RequestError(say(language, 'Could not read the Tuya device list. Check the Homebridge UI log for connection details.', 'Die Geräteliste von Tuya konnte nicht gelesen werden. Details zur Verbindung stehen im Log der Homebridge-Oberfläche.'), { status: 502 });
    }
  }

  async exportDiagnostic(payload) {
    const language = readLanguage(payload?.language);
    const session = this.session;
    if (!session) {
      throw new RequestError(say(language, 'Load the device list again before exporting.', 'Vor dem Export bitte die Geräteliste neu laden.'), { status: 409 });
    }
    const device = session.devices.find(item => item.id === payload?.deviceId);
    if (!device) {
      throw new RequestError(say(language, 'The selected device is no longer available. Reload the device list.', 'Das gewählte Gerät ist nicht mehr da. Bitte die Geräteliste neu laden.'), { status: 404 });
    }
    try {
      const response = await session.api.get(`/v2.0/cloud/thing/${encodeURIComponent(device.id)}/model`);
      let thingModel;
      if (response.success && typeof response.result?.model === 'string') {
        try {
          thingModel = JSON.parse(response.result.model);
        } catch {
          thingModel = undefined;
        }
      }
      return buildDeviceDiagnosticReport({ device, thingModel });
    } catch {
      return buildDeviceDiagnosticReport({ device });
    }
  }
}

new TuyaAutoUiServer();
