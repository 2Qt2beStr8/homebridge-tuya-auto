import type { Log, TuyaApi } from './api.js';
import type { DeviceStatus, SchemaEntry, SchemaMode, SchemaType, TuyaDevice } from './types.js';

interface RawHome {
  home_id: number | string;
  name?: string;
}

interface RawDevice {
  id: string;
  name: string;
  category: string;
  online: boolean;
  product_id: string;
  product_name: string;
  owner_id: string;
  status?: DeviceStatus[];
}

interface RawSpecEntry {
  code: string;
  type: string;
  values: string;
}

export interface RawSpec {
  status?: RawSpecEntry[];
  functions?: RawSpecEntry[];
}

export class TuyaCloudError extends Error {
  constructor(
    message: string,
    public readonly code: number,
  ) {
    super(message);
    this.name = 'TuyaCloudError';
  }
}

function parseValues(values: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(values);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function buildSchema(spec: RawSpec): SchemaEntry[] {
  const status = spec.status ?? [];
  const functions = spec.functions ?? [];
  const entries = new Map<string, SchemaEntry>();
  for (const item of [...status, ...functions]) {
    if (entries.has(item.code)) {
      continue;
    }
    const read = status.some(s => s.code === item.code);
    const write = functions.some(f => f.code === item.code);
    let mode: SchemaMode = '';
    if (read && write) {
      mode = 'rw';
    } else if (read) {
      mode = 'ro';
    } else if (write) {
      mode = 'wo';
    }
    entries.set(item.code, {
      code: item.code,
      mode,
      type: item.type as SchemaType,
      property: parseValues(item.values),
    });
  }
  return [...entries.values()].sort((a, b) => a.code.localeCompare(b.code));
}

export async function fetchDevices(api: TuyaApi, log: Log): Promise<TuyaDevice[]> {
  const homes = await api.get<RawHome[]>(`/v1.0/users/${encodeURIComponent(api.uid)}/homes`);
  if (!homes.success) {
    throw new TuyaCloudError(`Fetching homes failed: ${homes.msg}`, homes.code);
  }

  const devices: TuyaDevice[] = [];
  for (const home of homes.result ?? []) {
    const homeId = String(home.home_id);
    log.debug('Fetching devices of home %s', homeId);
    const list = await api.get<RawDevice[]>(`/v1.0/homes/${encodeURIComponent(homeId)}/devices`);
    if (!list.success) {
      log.warn('Fetching devices of home %s failed (code %s): %s', homeId, list.code, list.msg);
      continue;
    }
    for (const raw of list.result ?? []) {
      const spec = await api.get<RawSpec>(`/v1.0/devices/${encodeURIComponent(raw.id)}/specifications`);
      if (!spec.success) {
        log.warn('Fetching the schema of %s failed (code %s): %s', raw.name, spec.code, spec.msg);
      }
      devices.push({
        id: raw.id,
        name: raw.name,
        category: raw.category,
        online: raw.online,
        productId: raw.product_id,
        productName: raw.product_name,
        ownerId: raw.owner_id,
        schema: spec.success ? buildSchema(spec.result) : [],
        status: raw.status ?? [],
      });
    }
  }
  return devices;
}
