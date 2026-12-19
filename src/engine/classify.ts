import type { SchemaEntry, SchemaType, TuyaDevice } from '../tuya/types.js';

export type Capability =
  | { kind: 'switch'; code: string }
  | { kind: 'temperature'; code: string; divisor: number; min: number; max: number }
  | { kind: 'humidity'; code: string; divisor: number }
  | { kind: 'battery-state'; code: string; lowValues: string[] }
  | { kind: 'battery-level'; code: string; divisor: number }
  | { kind: 'power'; code: string; divisor: number }
  | { kind: 'voltage'; code: string; divisor: number }
  | { kind: 'current'; code: string; divisor: number }
  | { kind: 'energy'; code: string; divisor: number }
  | { kind: 'fault'; code: string };

export type DeviceKind = 'outlet' | 'climate-sensor' | 'unsupported';

export interface Classification {
  kind: DeviceKind;
  capabilities: Capability[];
  unhandled: string[];
}

const SWITCH_CODES = ['switch_1', 'switch'];
const TEMPERATURE_CODES = ['temp_current', 'va_temperature'];
const HUMIDITY_CODES = ['humidity_value', 'va_humidity'];
const BATTERY_LEVEL_CODES = ['battery_percentage', 'va_battery'];
const BATTERY_STATE_CODES = ['battery_state'];
const POWER_CODES = ['cur_power'];
const VOLTAGE_CODES = ['cur_voltage'];
const CURRENT_CODES = ['cur_current'];
const ENERGY_CODES = ['add_ele'];
const FAULT_CODES = ['fault'];
const IGNORED_CODES = new Set(['countdown', 'countdown_1', 'temp_unit_convert']);

function find(schema: SchemaEntry[], codes: string[], types: SchemaType[]): SchemaEntry | undefined {
  for (const code of codes) {
    const entry = schema.find(s => s.code === code && types.includes(s.type));
    if (entry) {
      return entry;
    }
  }
  return undefined;
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function scaleOf(entry: SchemaEntry): number {
  return num(entry.property['scale'], 0);
}

function unitOf(entry: SchemaEntry): string {
  const unit = entry.property['unit'];
  return typeof unit === 'string' ? unit.toLowerCase() : '';
}

export function convert(raw: number, divisor: number): number {
  return raw / divisor;
}

export function classify(device: TuyaDevice): Classification {
  const { schema } = device;
  const capabilities: Capability[] = [];
  const used = new Set<string>();
  const add = (capability: Capability): void => {
    capabilities.push(capability);
    used.add(capability.code);
  };

  const toggle = find(schema, SWITCH_CODES, ['Boolean']);
  if (toggle && (toggle.mode === 'rw' || toggle.mode === 'wo')) {
    add({ kind: 'switch', code: toggle.code });
  }

  const temperature = find(schema, TEMPERATURE_CODES, ['Integer']);
  if (temperature) {
    const divisor = 10 ** scaleOf(temperature);
    add({
      kind: 'temperature',
      code: temperature.code,
      divisor,
      min: num(temperature.property['min'], -200) / divisor,
      max: num(temperature.property['max'], 600) / divisor,
    });
  }

  const humidity = find(schema, HUMIDITY_CODES, ['Integer']);
  if (humidity) {
    add({ kind: 'humidity', code: humidity.code, divisor: 10 ** scaleOf(humidity) });
  }

  const batteryState = find(schema, BATTERY_STATE_CODES, ['Enum']);
  if (batteryState) {
    add({ kind: 'battery-state', code: batteryState.code, lowValues: ['low'] });
  }

  const batteryLevel = find(schema, BATTERY_LEVEL_CODES, ['Integer']);
  if (batteryLevel) {
    add({ kind: 'battery-level', code: batteryLevel.code, divisor: 10 ** scaleOf(batteryLevel) });
  }

  const power = find(schema, POWER_CODES, ['Integer']);
  if (power) {
    add({ kind: 'power', code: power.code, divisor: 10 ** scaleOf(power) * (unitOf(power) === 'kw' ? 0.001 : 1) });
  }

  const voltage = find(schema, VOLTAGE_CODES, ['Integer']);
  if (voltage) {
    add({ kind: 'voltage', code: voltage.code, divisor: 10 ** scaleOf(voltage) * (unitOf(voltage) === 'mv' ? 1000 : 1) });
  }

  const current = find(schema, CURRENT_CODES, ['Integer']);
  if (current) {
    add({ kind: 'current', code: current.code, divisor: 10 ** scaleOf(current) * (unitOf(current) === 'a' ? 1 : 1000) });
  }

  const energy = find(schema, ENERGY_CODES, ['Integer']);
  if (energy) {
    add({ kind: 'energy', code: energy.code, divisor: 10 ** scaleOf(energy) * (unitOf(energy) === 'wh' ? 1000 : 1) });
  }

  const fault = find(schema, FAULT_CODES, ['Bitmap']);
  if (fault) {
    add({ kind: 'fault', code: fault.code });
  }

  let kind: DeviceKind = 'unsupported';
  if (capabilities.some(c => c.kind === 'switch')) {
    kind = 'outlet';
  } else if (capabilities.some(c => c.kind === 'temperature' || c.kind === 'humidity')) {
    kind = 'climate-sensor';
  }

  const unhandled = schema
    .map(s => s.code)
    .filter(code => !used.has(code) && !IGNORED_CODES.has(code) && !code.endsWith('_coe'));

  return { kind, capabilities, unhandled };
}

export function summarize(classification: Classification): string {
  if (classification.capabilities.length === 0) {
    return 'no known capabilities';
  }
  return classification.capabilities.map(c => `${c.kind}(${c.code})`).join(', ');
}
