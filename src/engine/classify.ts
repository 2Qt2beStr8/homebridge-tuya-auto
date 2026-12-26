import { isFahrenheit, toCelsius } from '../temperature.js';
import type { SchemaEntry, SchemaType, TuyaDevice } from '../tuya/types.js';

export interface Range {
  code: string;
  min: number;
  max: number;
  divisor: number;
}

export interface CoverCommand {
  code: string;
  open: string;
  close: string;
  stop: string | undefined;
}

export interface LightColor {
  code: string;
  max: number;
}

export type AlarmKind = 'contact' | 'motion' | 'leak' | 'smoke';

export type Capability =
  | { kind: 'switch'; code: string }
  | {
      kind: 'light';
      code: string;
      brightness: Range | undefined;
      colorTemp: Range | undefined;
      color: LightColor | undefined;
      workMode: string | undefined;
    }
  | { kind: 'cover'; code: string; command: CoverCommand | undefined; target: Range | undefined; current: Range | undefined }
  /** min and max are in Celsius. With fahrenheit, the device reports Fahrenheit. */
  | { kind: 'temperature'; code: string; divisor: number; min: number; max: number; fahrenheit?: true }
  | { kind: 'humidity'; code: string; divisor: number }
  | { kind: 'battery-state'; code: string; lowValues: string[] }
  | { kind: 'battery-level'; code: string; divisor: number }
  | { kind: 'power'; code: string; divisor: number }
  | { kind: 'voltage'; code: string; divisor: number }
  | { kind: 'current'; code: string; divisor: number }
  | { kind: 'energy'; code: string; divisor: number }
  | { kind: 'fault'; code: string }
  | { kind: AlarmKind; code: string; activeValues: (string | number | boolean)[] };

export type AlarmCapability = Extract<Capability, { kind: AlarmKind }>;

export type DeviceKind = 'light' | 'cover' | 'outlet' | 'switch' | 'climate-sensor' | 'sensor' | 'unsupported';

export interface Classification {
  kind: DeviceKind;
  capabilities: Capability[];
  unhandled: string[];
}

const SWITCH_PATTERN = /^switch(_\d+)?$/;
const LIGHT_SWITCH_CODES = ['switch_led', 'switch_led_1'];
const BRIGHTNESS_CODES = ['bright_value_v2', 'bright_value'];
const COLOR_TEMP_CODES = ['temp_value_v2', 'temp_value'];
const COLOR_CODES = ['colour_data_v2', 'colour_data'];
const WORK_MODE_CODES = ['work_mode'];
const COVER_COMMAND_CODES = ['control'];
const COVER_TARGET_CODES = ['percent_control', 'position'];
const COVER_CURRENT_CODES = ['percent_state'];
const TEMPERATURE_CODES = ['temp_current', 'va_temperature'];
const HUMIDITY_CODES = ['humidity_value', 'va_humidity'];
const BATTERY_LEVEL_CODES = ['battery_percentage', 'va_battery'];
const BATTERY_STATE_CODES = ['battery_state'];
const POWER_CODES = ['cur_power'];
const VOLTAGE_CODES = ['cur_voltage'];
const CURRENT_CODES = ['cur_current'];
const ENERGY_CODES = ['add_ele'];
const FAULT_CODES = ['fault'];
const ALARM_SENSORS: { kind: AlarmKind; codes: string[] }[] = [
  { kind: 'contact', codes: ['doorcontact_state'] },
  { kind: 'motion', codes: ['pir', 'presence_state'] },
  { kind: 'leak', codes: ['watersensor_state'] },
  { kind: 'smoke', codes: ['smoke_sensor_status', 'smoke_sensor_state'] },
];
const INACTIVE_VALUE = /^(none|normal|0|clear|safe|close|closed|off)$/i;
const OUTLET_CATEGORIES = ['cz', 'pc'];
const IGNORED_CODES = /^(countdown(_\d+)?|temp_unit_convert)$/;

function writable(entry: SchemaEntry): boolean {
  return entry.mode === 'rw' || entry.mode === 'wo';
}

function find(
  schema: SchemaEntry[],
  codes: string[],
  types: SchemaType[],
  accept: (entry: SchemaEntry) => boolean = () => true,
): SchemaEntry | undefined {
  for (const code of codes) {
    const entry = schema.find(s => s.code === code && types.includes(s.type) && accept(s));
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
  return Math.min(6, Math.max(-6, Math.trunc(num(entry.property['scale'], 0))));
}

function unitOf(entry: SchemaEntry): string {
  const unit = entry.property['unit'];
  return typeof unit === 'string' ? unit.toLowerCase() : '';
}

function enumValues(entry: SchemaEntry): string[] {
  const range = entry.property['range'];
  return Array.isArray(range) ? range.filter((value): value is string => typeof value === 'string') : [];
}

function activeValuesOf(entry: SchemaEntry): (string | number | boolean)[] {
  if (entry.type === 'Boolean') {
    return [true];
  }
  return enumValues(entry).filter(value => !INACTIVE_VALUE.test(value));
}

function rangeOf(entry: SchemaEntry, fallbackMin: number, fallbackMax: number): Range {
  const divisor = 10 ** scaleOf(entry);
  const rawMin = num(entry.property['min'], fallbackMin);
  const rawMax = num(entry.property['max'], fallbackMax);
  const validRange = rawMax > rawMin;
  return {
    code: entry.code,
    min: (validRange ? rawMin : fallbackMin) / divisor,
    max: (validRange ? rawMax : fallbackMax) / divisor,
    divisor,
  };
}

function coverCommand(entry: SchemaEntry | undefined): CoverCommand | undefined {
  if (!entry) {
    return undefined;
  }
  const values = enumValues(entry);
  const open = values.find(value => value.toLowerCase() === 'open');
  const close = values.find(value => value.toLowerCase() === 'close');
  if (open === undefined || close === undefined) {
    return undefined;
  }
  return { code: entry.code, open, close, stop: values.find(value => value.toLowerCase() === 'stop') };
}

export function convert(raw: number, divisor: number): number {
  return raw / divisor;
}

export function isAlarm(capability: Capability): capability is AlarmCapability {
  return ALARM_SENSORS.some(sensor => sensor.kind === capability.kind);
}

export function classify(device: TuyaDevice): Classification {
  const { schema } = device;
  const capabilities: Capability[] = [];
  const used = new Set<string>();
  const add = (capability: Capability, ...also: string[]): void => {
    capabilities.push(capability);
    used.add(capability.code);
    for (const code of also) {
      used.add(code);
    }
  };
  const codesOf = (entries: (SchemaEntry | undefined)[]): string[] => entries.flatMap(entry => (entry ? [entry.code] : []));

  const toggles = schema
    .filter(s => s.type === 'Boolean' && writable(s) && SWITCH_PATTERN.test(s.code))
    .sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));
  for (const toggle of toggles) {
    add({ kind: 'switch', code: toggle.code });
  }

  const lightSwitch = find(schema, LIGHT_SWITCH_CODES, ['Boolean'], writable);
  if (lightSwitch) {
    const brightness = find(schema, BRIGHTNESS_CODES, ['Integer'], writable);
    const colorTemp = find(schema, COLOR_TEMP_CODES, ['Integer'], writable);
    const color = find(schema, COLOR_CODES, ['Json'], writable);
    const workMode = find(schema, WORK_MODE_CODES, ['Enum']);
    add(
      {
        kind: 'light',
        code: lightSwitch.code,
        brightness: brightness ? rangeOf(brightness, 10, 1000) : undefined,
        colorTemp: colorTemp ? rangeOf(colorTemp, 0, 1000) : undefined,
        color: color ? { code: color.code, max: color.code.endsWith('_v2') ? 1000 : 255 } : undefined,
        workMode: workMode?.code,
      },
      ...codesOf([brightness, colorTemp, color, workMode]),
    );
  }

  const commandEntry = find(schema, COVER_COMMAND_CODES, ['Enum'], writable);
  const command = coverCommand(commandEntry);
  const targetEntry = find(schema, COVER_TARGET_CODES, ['Integer'], writable);
  const target = targetEntry ? rangeOf(targetEntry, 0, 100) : undefined;
  const currentEntry = find(schema, COVER_CURRENT_CODES, ['Integer']);
  const current = currentEntry ? rangeOf(currentEntry, 0, 100) : undefined;
  const primary = target ?? command;
  if (primary && (command !== undefined || target?.code === 'percent_control')) {
    add({ kind: 'cover', code: primary.code, command, target, current }, ...codesOf([commandEntry, currentEntry]));
  }

  const temperature = find(schema, TEMPERATURE_CODES, ['Integer']);
  if (temperature) {
    const divisor = 10 ** scaleOf(temperature);
    const min = num(temperature.property['min'], -200) / divisor;
    const max = num(temperature.property['max'], 600) / divisor;
    const base = { kind: 'temperature' as const, code: temperature.code, divisor };
    add(isFahrenheit(temperature.property['unit']) ? { ...base, min: toCelsius(min), max: toCelsius(max), fahrenheit: true } : { ...base, min, max });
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

  const current2 = find(schema, CURRENT_CODES, ['Integer']);
  if (current2) {
    add({ kind: 'current', code: current2.code, divisor: 10 ** scaleOf(current2) * (unitOf(current2) === 'a' ? 1 : 1000) });
  }

  const energy = find(schema, ENERGY_CODES, ['Integer']);
  if (energy) {
    add({ kind: 'energy', code: energy.code, divisor: 10 ** scaleOf(energy) * (unitOf(energy) === 'wh' ? 1000 : 1) });
  }

  const fault = find(schema, FAULT_CODES, ['Bitmap']);
  if (fault) {
    add({ kind: 'fault', code: fault.code });
  }

  for (const sensor of ALARM_SENSORS) {
    const entry = find(schema, sensor.codes, ['Boolean', 'Enum']);
    if (entry) {
      add({ kind: sensor.kind, code: entry.code, activeValues: activeValuesOf(entry) });
    }
  }

  const has = (kind: Capability['kind']): boolean => capabilities.some(c => c.kind === kind);
  let kind: DeviceKind = 'unsupported';
  if (has('light')) {
    kind = 'light';
  } else if (has('cover')) {
    kind = 'cover';
  } else if (has('switch')) {
    const metered = has('power') || has('energy') || has('voltage') || has('current');
    kind = metered || OUTLET_CATEGORIES.includes(device.category) ? 'outlet' : 'switch';
  } else if (has('temperature') || has('humidity')) {
    kind = 'climate-sensor';
  } else if (capabilities.some(isAlarm)) {
    kind = 'sensor';
  }

  const unhandled = schema
    .map(s => s.code)
    .filter(code => !used.has(code) && !IGNORED_CODES.test(code) && !code.endsWith('_coe'));

  return { kind, capabilities, unhandled };
}

export function summarize(classification: Classification): string {
  if (classification.capabilities.length === 0) {
    return 'no known capabilities';
  }
  return classification.capabilities.map(c => `${c.kind}(${c.code})`).join(', ');
}
