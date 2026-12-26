import { isFahrenheit } from '../temperature.js';
import type { SchemaEntry, SchemaType, TuyaDevice } from '../tuya/types.js';

export type ExtraKind = 'fan' | 'thermostat' | 'humidifier' | 'purifier' | 'garage' | 'air-quality';
export type SensorKind = 'pm25' | 'co2' | 'co';

export interface Scaled {
  code: string;
  min: number;
  max: number;
  divisor: number;
  step: number;
  /** The device counts in Fahrenheit. min, max and step are in its own unit. */
  fahrenheit?: true;
}

export interface FanSpeed {
  code: string;
  percent: Scaled | undefined;
  steps: string[];
}

export interface ModeControl {
  code: string;
  values: string[];
  heat: string | undefined;
  cool: string | undefined;
  auto: string | undefined;
}

export interface AirSensor {
  kind: SensorKind;
  code: string;
  divisor: number;
}

export interface ExtraPlan {
  kind: ExtraKind;
  power: string | undefined;
  speed: FanSpeed | undefined;
  swing: string | undefined;
  target: Scaled | undefined;
  current: Scaled | undefined;
  mode: ModeControl | undefined;
  dehumidifier: boolean;
  door: string | undefined;
  sensors: AirSensor[];
}

const SENSOR_CODES: { kind: SensorKind; code: string }[] = [
  { kind: 'pm25', code: 'pm25_value' },
  { kind: 'co2', code: 'co2_value' },
  { kind: 'co', code: 'co_value' },
];
const POWER_CODES = ['switch', 'switch_1'];
const SPEED_PERCENT_CODES = ['fan_speed_percent', 'fan_speed'];
const SPEED_ENUM_CODES = ['fan_speed_enum', 'fan_speed', 'speed'];
const SWING_CODES = ['switch_horizontal', 'switch_vertical'];
const HUMIDITY_SET_CODES = ['humidity_set', 'dehumidify_set_value'];
const HUMIDITY_CURRENT_CODES = ['humidity_current', 'humidity_indoor', 'humidity_value'];

function writable(entry: SchemaEntry): boolean {
  return entry.mode === 'rw' || entry.mode === 'wo';
}

function pick(schema: SchemaEntry[], codes: string[], types: SchemaType[], needWrite = false): SchemaEntry | undefined {
  for (const code of codes) {
    const entry = schema.find(item => item.code === code && types.includes(item.type) && (!needWrite || writable(item)));
    if (entry) {
      return entry;
    }
  }
  return undefined;
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function divisorOf(entry: SchemaEntry): number {
  const scale = Math.min(6, Math.max(-6, Math.trunc(num(entry.property['scale'], 0))));
  return 10 ** scale;
}

function enumValues(entry: SchemaEntry): string[] {
  const range = entry.property['range'];
  return Array.isArray(range) ? range.filter((value): value is string => typeof value === 'string') : [];
}

function scaledOf(entry: SchemaEntry): Scaled {
  const divisor = divisorOf(entry);
  const rawMin = num(entry.property['min'], 0);
  const rawMax = num(entry.property['max'], 100 * divisor);
  const validRange = rawMax > rawMin;
  const rawStep = Math.abs(num(entry.property['step'], 1));
  return {
    code: entry.code,
    min: (validRange ? rawMin : 0) / divisor,
    max: (validRange ? rawMax : 100 * divisor) / divisor,
    divisor,
    step: (rawStep > 0 ? rawStep : 1) / divisor,
    ...(isFahrenheit(entry.property['unit']) ? { fahrenheit: true as const } : {}),
  };
}

function modeOf(schema: SchemaEntry[]): ModeControl | undefined {
  const entry = pick(schema, ['mode'], ['Enum'], true);
  if (!entry) {
    return undefined;
  }
  const values = enumValues(entry);
  const first = (candidates: string[]): string | undefined => values.find(value => candidates.includes(value.toLowerCase()));
  return {
    code: entry.code,
    values,
    heat: first(['hot', 'heat', 'heating', 'manual']),
    cool: first(['cold', 'cool', 'cooling']),
    auto: first(['auto']),
  };
}

function fanSpeed(schema: SchemaEntry[]): FanSpeed | undefined {
  const percent = pick(schema, SPEED_PERCENT_CODES, ['Integer'], true);
  if (percent) {
    return { code: percent.code, percent: scaledOf(percent), steps: [] };
  }
  const steps = pick(schema, SPEED_ENUM_CODES, ['Enum'], true);
  if (steps) {
    const values = enumValues(steps);
    if (values.length > 0) {
      return { code: steps.code, percent: undefined, steps: values };
    }
  }
  return undefined;
}

function airSensors(schema: SchemaEntry[]): AirSensor[] {
  const result: AirSensor[] = [];
  for (const sensor of SENSOR_CODES) {
    const entry = pick(schema, [sensor.code], ['Integer']);
    if (entry) {
      result.push({ kind: sensor.kind, code: entry.code, divisor: divisorOf(entry) });
    }
  }
  return result;
}

/**
 * Detects devices that the basic classification does not cover: fans, thermostats, air conditioners,
 * humidifiers, dehumidifiers, air purifiers, garage doors and air quality sensors.
 * Returns undefined for everything else, so other devices keep their behaviour.
 * A garage door is only detected with a door contact, because without it the state would only be a guess.
 */
export function classifyExtra(device: TuyaDevice): ExtraPlan | undefined {
  const { schema, category } = device;
  const power = pick(schema, POWER_CODES, ['Boolean'], true)?.code;
  const base: Omit<ExtraPlan, 'kind'> = {
    power,
    speed: undefined,
    swing: undefined,
    target: undefined,
    current: undefined,
    mode: undefined,
    dehumidifier: false,
    door: undefined,
    sensors: airSensors(schema),
  };

  if (category === 'ckmkzq' && power) {
    const door = pick(schema, ['doorcontact_state'], ['Boolean'])?.code;
    return door ? { ...base, kind: 'garage', door } : undefined;
  }

  const tempSet = pick(schema, ['temp_set'], ['Integer'], true);
  if (tempSet && power) {
    const current = pick(schema, ['temp_current'], ['Integer']);
    return { ...base, kind: 'thermostat', target: scaledOf(tempSet), current: current ? scaledOf(current) : undefined, mode: modeOf(schema) };
  }

  const humiditySet = pick(schema, HUMIDITY_SET_CODES, ['Integer'], true);
  if (humiditySet && power) {
    const current = pick(schema, HUMIDITY_CURRENT_CODES, ['Integer']);
    return {
      ...base,
      kind: 'humidifier',
      target: scaledOf(humiditySet),
      current: current ? scaledOf(current) : undefined,
      dehumidifier: humiditySet.code === 'dehumidify_set_value' || category === 'cs',
    };
  }

  const speed = fanSpeed(schema);
  if (category === 'kj' && power) {
    return { ...base, kind: 'purifier', speed, mode: modeOf(schema) };
  }
  if (speed && power && (category === 'fs' || category === 'fsd' || speed.code === 'fan_speed_percent')) {
    return { ...base, kind: 'fan', speed, swing: pick(schema, SWING_CODES, ['Boolean'], true)?.code };
  }

  if (!power && base.sensors.length > 0) {
    return { ...base, kind: 'air-quality' };
  }
  return undefined;
}
