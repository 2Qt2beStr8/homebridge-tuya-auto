import type { DeviceStatus, TuyaDevice } from './tuya/types.js';

export interface DeviceDiagnosticInput {
  device: TuyaDevice;
  generatedAt?: Date;
  thingModel?: unknown;
}

export interface DeviceDiagnosticReport {
  formatVersion: 1;
  generatedAt: string;
  device: {
    category: string;
    product: string | undefined;
    online: boolean;
    schema: Array<{
      code: string;
      mode: string;
      type: string;
      property: Record<string, string | number | boolean | string[]>;
    }>;
    status: Array<{
      code: string;
      valueType: 'boolean' | 'number' | 'string';
    }>;
    thingModel: unknown;
  };
}

const SENSITIVE_CODE = /(password|passwd|pwd|passcode|pin|token|secret|local.?key|credential|unlock|verification|verify|auth|security|account|phone|mobile|email|id.?card|identity|serial.?number|device.?id|home.?id|owner.?id)/i;

function isSafeCode(code: string): boolean {
  return !SENSITIVE_CODE.test(code);
}

const SAFE_PROPERTY_KEYS = new Set([
  'type', 'min', 'max', 'scale', 'step', 'unit', 'values', 'range',
  'minLength', 'maxLength', 'precision', 'property',
]);

function safeProperty(value: Record<string, unknown>): Record<string, string | number | boolean | string[]> {
  const result: Record<string, string | number | boolean | string[]> = {};
  for (const [key, item] of Object.entries(value)) {
    if (!SAFE_PROPERTY_KEYS.has(key)) continue;
    if (typeof item === 'string' || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item))) {
      result[key] = item;
    } else if (Array.isArray(item) && item.every(entry => typeof entry === 'string')) {
      result[key] = item;
    }
  }
  return result;
}

function safeThingModel(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const model = value as Record<string, unknown>;
  const services = model['services'];
  if (!Array.isArray(services)) return undefined;
  return {
    services: services.flatMap(service => {
      if (typeof service !== 'object' || service === null || Array.isArray(service)) return [];
      const properties = (service as Record<string, unknown>)['properties'];
      if (!Array.isArray(properties)) return [];
      return [{
        properties: properties.flatMap(property => {
          if (typeof property !== 'object' || property === null || Array.isArray(property)) return [];
          const item = property as Record<string, unknown>;
          if (typeof item['code'] !== 'string' || !isSafeCode(item['code'])) return [];
          const typeSpec = item['typeSpec'];
          return [{
            code: item['code'],
            accessMode: typeof item['accessMode'] === 'string' ? item['accessMode'] : undefined,
            abilityId: typeof item['abilityId'] === 'number' ? item['abilityId'] : undefined,
            typeSpec: typeof typeSpec === 'object' && typeSpec !== null && !Array.isArray(typeSpec)
              ? safeProperty(typeSpec as Record<string, unknown>)
              : undefined,
          }];
        }),
      }];
    }),
  };
}

/**
 * Builds a shareable, opt-in device report. Names, device/home/owner IDs, live values,
 * credentials, local keys, network addresses and account information are deliberately excluded.
 */
export function buildDeviceDiagnosticReport(input: DeviceDiagnosticInput): DeviceDiagnosticReport {
  const { device } = input;
  const status: DeviceStatus[] = Array.isArray(device.status) ? device.status : [];
  return {
    formatVersion: 1,
    generatedAt: (input.generatedAt ?? new Date()).toISOString(),
    device: {
      category: device.category,
      product: device.productName || undefined,
      online: device.online,
      schema: device.schema.filter(entry => isSafeCode(entry.code)).map(entry => ({
        code: entry.code,
        mode: entry.mode,
        type: entry.type,
        property: safeProperty(entry.property),
      })),
      status: status.filter(entry => isSafeCode(entry.code)).map(entry => ({
        code: entry.code,
        valueType: typeof entry.value === 'boolean' ? 'boolean' : typeof entry.value === 'number' ? 'number' : 'string',
      })),
      thingModel: safeThingModel(input.thingModel),
    },
  };
}
