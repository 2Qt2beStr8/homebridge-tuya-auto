import type { Log, TuyaApi } from './api.js';
import type { DeviceStatus, SchemaEntry, SchemaMode, SchemaType, TuyaDevice } from './types.js';
import { shouldReadModel } from './model-cache.js';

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
  values?: string;
}

export interface RawSpec {
  status?: RawSpecEntry[];
  functions?: RawSpecEntry[];
}

export interface DeviceState {
  online: boolean;
  status: DeviceStatus[];
  /** Device name from the regular status update. Not set for live updates. */
  name?: string;
}

export interface DeviceList {
  homeIds: string[];
  devices: TuyaDevice[];
}

const STATUS_FALLBACK_INTERVAL_MS = 10 * 60_000;
const statusFallbackAttempts = new WeakMap<TuyaApi, Map<string, number>>();

export interface Command {
  code: string;
  value: string | number | boolean;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDeviceStatus(value: unknown): value is DeviceStatus {
  if (!isRecord(value) || typeof value['code'] !== 'string' || value['code'].trim() === '') {
    return false;
  }
  const entry = value['value'];
  return typeof entry === 'string' || typeof entry === 'boolean' || (typeof entry === 'number' && Number.isFinite(entry));
}

function parseDeviceStatus(value: unknown): DeviceStatus[] {
  return Array.isArray(value) ? value.filter(isDeviceStatus) : [];
}

function isRawSpecEntry(value: unknown): value is RawSpecEntry {
  return isRecord(value)
    && typeof value['code'] === 'string'
    && typeof value['type'] === 'string'
    && (value['values'] === undefined || typeof value['values'] === 'string');
}

export function buildSchema(spec: RawSpec): SchemaEntry[] {
  const raw: Record<string, unknown> = isRecord(spec) ? spec : {};
  const status = Array.isArray(raw['status']) ? raw['status'].filter(isRawSpecEntry) : [];
  const functions = Array.isArray(raw['functions']) ? raw['functions'].filter(isRawSpecEntry) : [];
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
      property: parseValues(item.values ?? '{}'),
    });
  }
  return [...entries.values()].sort((a, b) => a.code.localeCompare(b.code));
}

/** Data point numbers from the answer of the shadow properties request. */
export function parseShadowDpIds(result: unknown): Map<string, number> {
  const ids = new Map<string, number>();
  const properties = isRecord(result) ? result['properties'] : undefined;
  if (!Array.isArray(properties)) {
    return ids;
  }
  for (const item of properties as unknown[]) {
    if (isRecord(item) && typeof item['code'] === 'string' && typeof item['dp_id'] === 'number') {
      ids.set(item['code'], item['dp_id']);
    }
  }
  return ids;
}

/** Data point numbers from the answer of the thing model request. The model is a JSON text with services and properties. */
export function parseModelDpIds(result: unknown): Map<string, number> {
  const ids = new Map<string, number>();
  const text = isRecord(result) ? result['model'] : undefined;
  if (typeof text !== 'string') {
    return ids;
  }
  let model: unknown;
  try {
    model = JSON.parse(text);
  } catch {
    return ids;
  }
  const services = isRecord(model) ? model['services'] : undefined;
  if (!Array.isArray(services)) {
    return ids;
  }
  for (const service of services as unknown[]) {
    const properties = isRecord(service) ? service['properties'] : undefined;
    if (!Array.isArray(properties)) {
      continue;
    }
    for (const item of properties as unknown[]) {
      if (isRecord(item) && typeof item['code'] === 'string' && typeof item['abilityId'] === 'number') {
        ids.set(item['code'], item['abilityId']);
      }
    }
  }
  return ids;
}

/** Asks Tuya for the data point numbers of a device. Returns an empty map if Tuya does not tell them. */
export async function fetchDpIds(api: TuyaApi, deviceId: string): Promise<Map<string, number>> {
  const id = encodeURIComponent(deviceId);
  const shadow = await api.get<unknown>(`/v2.0/cloud/thing/${id}/shadow/properties`);
  if (shadow.success) {
    const ids = parseShadowDpIds(shadow.result);
    if (ids.size > 0) {
      return ids;
    }
  }
  const model = await api.get<unknown>(`/v2.0/cloud/thing/${id}/model`);
  return model.success ? parseModelDpIds(model.result) : new Map<string, number>();
}

/** Lines for the debug log: the data points that Tuya reports for a device, with value, number and type. */
export function describeShadow(result: unknown): string[] {
  const properties = isRecord(result) ? result['properties'] : undefined;
  if (!Array.isArray(properties)) {
    return [];
  }
  return (properties as unknown[]).filter(isRecord).map(item => `${String(item['code'])}=${String(item['value'])} (dp ${String(item['dp_id'])}, ${String(item['type'])})`);
}

/** Lines for the debug log: the properties of the thing model with access mode and range. */
export function describeModel(result: unknown): string[] {
  const text = isRecord(result) ? result['model'] : undefined;
  if (typeof text !== 'string') {
    return [];
  }
  let model: unknown;
  try {
    model = JSON.parse(text);
  } catch {
    return [];
  }
  const services = isRecord(model) ? model['services'] : undefined;
  if (!Array.isArray(services)) {
    return [];
  }
  const lines: string[] = [];
  for (const service of services as unknown[]) {
    const properties = isRecord(service) ? service['properties'] : undefined;
    if (!Array.isArray(properties)) {
      continue;
    }
    for (const item of properties as unknown[]) {
      if (isRecord(item) && typeof item['code'] === 'string') {
        lines.push(`${item['code']} [${String(item['accessMode'])}] ${JSON.stringify(item['typeSpec'])}`);
      }
    }
  }
  return lines;
}

/** A writable number property from the thing model whose code starts with countdown or is called Duration. Undefined if the model has none. */
export function countdownFromModel(result: unknown): SchemaEntry | undefined {
  const text = isRecord(result) ? result['model'] : undefined;
  if (typeof text !== 'string') {
    return undefined;
  }
  let model: unknown;
  try {
    model = JSON.parse(text);
  } catch {
    return undefined;
  }
  const services = isRecord(model) ? model['services'] : undefined;
  if (!Array.isArray(services)) {
    return undefined;
  }
  for (const service of services as unknown[]) {
    const properties = isRecord(service) ? service['properties'] : undefined;
    if (!Array.isArray(properties)) {
      continue;
    }
    for (const item of properties as unknown[]) {
      if (!isRecord(item)) {
        continue;
      }
      const code = item['code'];
      const access = item['accessMode'];
      const spec = item['typeSpec'];
      if (typeof code !== 'string' || (!code.startsWith('countdown') && code.toLowerCase() !== 'duration') || typeof access !== 'string' || !access.includes('w')) {
        continue;
      }
      if (isRecord(spec) && spec['type'] === 'value') {
        return { code, mode: 'rw', type: 'Integer' as SchemaType, property: spec };
      }
    }
  }
  return undefined;
}

/** Countdown entries found in the thing model, kept for the next reading of the device list. A device without one is stored as undefined. */
const modelCountdowns = new Map<string, SchemaEntry | undefined>();
/** Devices whose thing model could not be read, with the time of the failed read. */
const modelFailedAt = new Map<string, number>();

/** True for a device whose schema is very short and has no countdown, for example a pump with a timer. */
function lacksCountdown(schema: SchemaEntry[]): boolean {
  return schema.length > 0 && schema.length <= 2 && !schema.some(entry => entry.code.includes('countdown'));
}

/** Shows which data points Tuya reports for the device in the debug log and returns the countdown of the thing model, if there is one. */
async function readModelCountdown(api: TuyaApi, log: Log, name: string, deviceId: string): Promise<{ done: boolean; countdown: SchemaEntry | undefined }> {
  const id = encodeURIComponent(deviceId);
  const shadow = await api.get<unknown>(`/v2.0/cloud/thing/${id}/shadow/properties`);
  const reported = shadow.success ? describeShadow(shadow.result) : [];
  log.debug('%s: Tuya reports these data points: %s', name, reported.length > 0 ? reported.join('; ') : `none (${shadow.success ? 'empty' : `code ${shadow.code}: ${shadow.msg}`})`);
  const model = await api.get<unknown>(`/v2.0/cloud/thing/${id}/model`);
  const modelled = model.success ? describeModel(model.result) : [];
  log.debug('%s: thing model: %s', name, modelled.length > 0 ? modelled.join('; ') : `none (${model.success ? 'empty' : `code ${model.code}: ${model.msg}`})`);
  const found = model.success ? countdownFromModel(model.result) : undefined;
  if (found) {
    log.debug('%s: the countdown %s comes from the thing model of the device', name, found.code);
  } else {
    log.debug('%s: the thing model has no countdown that can be written', name);
  }
  return { done: model.success, countdown: found };
}

function parseHomeId(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined;
  const id = value['home_id'];
  if (typeof id === 'string' && id.trim() !== '') return id;
  if (typeof id === 'number' && Number.isSafeInteger(id) && id >= 0) return String(id);
  return undefined;
}

function parseRawDevice(value: unknown): RawDevice | undefined {
  if (!isRecord(value) || typeof value['id'] !== 'string' || value['id'].trim() === '') {
    return undefined;
  }
  const id = value['id'];
  return {
    id,
    name: typeof value['name'] === 'string' && value['name'].trim() !== '' ? value['name'] : id,
    category: typeof value['category'] === 'string' ? value['category'] : '',
    online: typeof value['online'] === 'boolean' ? value['online'] : false,
    product_id: typeof value['product_id'] === 'string' ? value['product_id'] : '',
    product_name: typeof value['product_name'] === 'string' ? value['product_name'] : '',
    owner_id: typeof value['owner_id'] === 'string' ? value['owner_id'] : '',
    status: parseDeviceStatus(value['status']),
  };
}

async function listHomeIds(api: TuyaApi): Promise<string[]> {
  const homes = await api.get<unknown>(`/v1.0/users/${encodeURIComponent(api.uid)}/homes`);
  if (!homes.success) {
    throw new TuyaCloudError(`Fetching homes failed: ${homes.msg}`, homes.code);
  }
  if (homes.result == null) return [];
  if (!Array.isArray(homes.result)) {
    throw new TuyaCloudError('Fetching homes failed: the answer is not a list.', -1);
  }
  return [...new Set(homes.result.map(parseHomeId).filter((id): id is string => id !== undefined))];
}

async function listHomeDevices(api: TuyaApi, homeId: string): Promise<RawDevice[]> {
  const list = await api.get<unknown>(`/v1.0/homes/${encodeURIComponent(homeId)}/devices`);
  if (!list.success) {
    throw new TuyaCloudError(`Fetching devices of home ${homeId} failed: ${list.msg}`, list.code);
  }
  if (list.result == null) return [];
  if (!Array.isArray(list.result)) {
    throw new TuyaCloudError(`Fetching devices of home ${homeId} failed: the answer is not a list.`, -1);
  }
  return list.result.map(parseRawDevice).filter((device): device is RawDevice => device !== undefined);
}

async function fetchStatusOf(api: TuyaApi, deviceId: string): Promise<DeviceStatus[]> {
  const res = await api.get<DeviceStatus[]>(`/v1.0/devices/${encodeURIComponent(deviceId)}/status`);
  return res.success ? parseDeviceStatus(res.result) : [];
}

async function fetchStatusFallback(api: TuyaApi, deviceId: string, previous: DeviceStatus[] = [], now = Date.now()): Promise<DeviceStatus[]> {
  let attempts = statusFallbackAttempts.get(api);
  if (!attempts) {
    attempts = new Map<string, number>();
    statusFallbackAttempts.set(api, attempts);
  }
  const lastAttempt = attempts.get(deviceId);
  if (lastAttempt !== undefined && now - lastAttempt < STATUS_FALLBACK_INTERVAL_MS) {
    return previous;
  }
  attempts.set(deviceId, now);
  const status = await fetchStatusOf(api, deviceId);
  return status.length > 0 ? status : previous;
}

/**
 * Reads the data points that Tuya has for one device. Unlike fetchStatusOf it throws if Tuya refuses or the answer is not a list,
 * so a caller can tell "the device says off" from "not known".
 */
export async function fetchDeviceStatus(api: TuyaApi, deviceId: string): Promise<DeviceStatus[]> {
  const res = await api.get<DeviceStatus[]>(`/v1.0/devices/${encodeURIComponent(deviceId)}/status`);
  if (!res.success) {
    throw new TuyaCloudError(`Reading the status failed: ${res.msg}`, res.code);
  }
  if (!Array.isArray(res.result)) {
    throw new TuyaCloudError('Reading the status failed: the answer is not a list.', -1);
  }
  return parseDeviceStatus(res.result);
}

/**
 * Reads the devices of all homes with their schema and status.
 * `wantsModel` says if the thing model of a device with a very short schema is read too (a pump with a timer). Without it, every such device is read.
 */
export async function fetchDevices(api: TuyaApi, log: Log, wantsModel?: (name: string, category: string, id: string) => boolean): Promise<DeviceList> {
  const homeIds = await listHomeIds(api);
  const devices: TuyaDevice[] = [];
  for (const homeId of homeIds) {
    log.debug('Fetching devices of a home');
    for (const raw of await listHomeDevices(api, homeId)) {
      const spec = await api.get<RawSpec>(`/v1.0/devices/${encodeURIComponent(raw.id)}/specifications`);
      if (!spec.success) {
        log.warn('Fetching the schema of %s failed (code %s): %s', raw.name, spec.code, spec.msg);
      }
      const listedStatus = parseDeviceStatus(raw.status);
      const status = listedStatus.length > 0 ? listedStatus : await fetchStatusFallback(api, raw.id);
      let schema = spec.success ? buildSchema(spec.result) : [];
      if (lacksCountdown(schema) && (wantsModel?.(raw.name, raw.category, raw.id) ?? true)) {
        if (shouldReadModel(modelCountdowns.has(raw.id), modelFailedAt.get(raw.id), Date.now())) {
          const read = await readModelCountdown(api, log, raw.name, raw.id).catch((error: unknown) => {
            log.debug('%s: the thing model could not be read: %s', raw.name, error instanceof Error ? error.message : String(error));
            return { done: false, countdown: undefined };
          });
          if (read.done) {
            modelCountdowns.set(raw.id, read.countdown);
            modelFailedAt.delete(raw.id);
          } else {
            modelFailedAt.set(raw.id, Date.now());
          }
        }
        const countdown = modelCountdowns.get(raw.id);
        if (countdown) {
          schema = [...schema, countdown].sort((a, b) => a.code.localeCompare(b.code));
        }
      }
      devices.push({
        id: raw.id,
        name: raw.name,
        category: raw.category,
        online: raw.online,
        productId: raw.product_id,
        productName: raw.product_name,
        ownerId: raw.owner_id,
        schema,
        status,
      });
    }
  }
  return { homeIds, devices };
}

export async function fetchStatuses(api: TuyaApi, homeIds: string[], previousStates?: ReadonlyMap<string, DeviceState>, now = Date.now()): Promise<Map<string, DeviceState>> {
  const states = new Map<string, DeviceState>();
  const knownIds = new Set<string>();
  for (const homeId of homeIds) {
    for (const raw of await listHomeDevices(api, homeId)) {
      knownIds.add(raw.id);
      const listedStatus = parseDeviceStatus(raw.status);
      const previous = previousStates?.get(raw.id)?.status ?? [];
      const status = listedStatus.length > 0 ? listedStatus : await fetchStatusFallback(api, raw.id, previous, now);
      states.set(raw.id, { online: raw.online, status, name: raw.name });
    }
  }
  const attempts = statusFallbackAttempts.get(api);
  if (attempts) {
    for (const id of attempts.keys()) {
      if (!knownIds.has(id)) attempts.delete(id);
    }
  }
  return states;
}

export async function sendCommands(api: TuyaApi, deviceId: string, commands: Command[]): Promise<void> {
  const res = await api.post<boolean>(`/v1.0/devices/${encodeURIComponent(deviceId)}/commands`, { commands });
  if (!res.success) {
    throw new TuyaCloudError(`Command failed: ${res.msg}`, res.code);
  }
}

/** Sets one property through the thing model interface. Needed for data points that the schema of the device does not list, for example the Duration of a pump. */
export async function issueProperty(api: TuyaApi, deviceId: string, code: string, value: string | number | boolean): Promise<void> {
  const res = await api.post<boolean>(`/v2.0/cloud/thing/${encodeURIComponent(deviceId)}/shadow/properties/issue`, { properties: JSON.stringify({ [code]: value }) });
  if (!res.success) {
    throw new TuyaCloudError(`Setting ${code} failed: ${res.msg}`, res.code);
  }
}
