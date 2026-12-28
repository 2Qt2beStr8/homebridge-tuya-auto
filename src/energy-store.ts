import { digits } from './language.js';
import type { Language } from './language.js';
import { canReplace, readEntries, writeEntries } from './json-file.js';
import type { Sums } from './run-meter.js';
import { costText, energyText } from './run-text.js';
import type { EnergyPrice } from './run-text.js';

export const ENERGY_FILE = 'tuya-auto-energy.json';
const DAYS_KEPT = 62;
const MONTHS_KEPT = 25;
/** The yearly estimate comes from the last days, and it needs at least one whole day. */
const RATE_DAYS = 30;
const RATE_MIN_MS = 24 * 3_600_000;
const YEAR_MS = 365 * 24 * 3_600_000;
/** If the power was known for less than this share of the time, the outlet used at least what was counted. */
const COMPLETE_SHARE = 0.95;
const ESTIMATE_SHARE = 0.1;

type Part = Sums;

const NOTHING: Part = { wattHours: 0, ms: 0, gapMs: 0, cloudMs: 0 };

interface Totals {
  name: string;
  /** When the counting began and up to when it goes. */
  since: number;
  until: number;
  days: Map<string, Part>;
  months: Map<string, Part>;
}

/** What the settings page shows. */
export interface EnergyOverview {
  devices: { name: string; since: number | undefined; lines: string[] }[];
  /** Lines for all outlets together. Empty if there is only one. */
  total: string[];
  /** One line each for the outlets that used nothing and those that could not be reached. */
  others: string[];
}

/** Less than this is shown as 0.0 Wh. */
const SHOWN_WATT_HOURS = 0.05;

/** The day in the time zone of Homebridge, for example 2026-12-26. */
export function dayOf(at: number): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const monthOf = (day: string): string => day.slice(0, 7);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function amount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function readParts(value: unknown): Map<string, Part> {
  const parts = new Map<string, Part>();
  for (const [key, item] of isRecord(value) ? Object.entries(value) : []) {
    const [wattHours, ms, cloudMs, gapMs] = Array.isArray(item) ? (item as unknown[]) : [];
    if (amount(wattHours) && amount(ms) && amount(cloudMs) && amount(gapMs)) {
      parts.set(key, { wattHours, ms, gapMs, cloudMs });
    }
  }
  return parts;
}

function readTotals(file: string): Map<string, Totals> {
  const all = new Map<string, Totals>();
  for (const [id, value] of readEntries(file)) {
    if (!isRecord(value)) {
      continue;
    }
    const { name, since, until, days, months } = value;
    if (typeof name === 'string' && amount(since) && amount(until)) {
      all.set(id, { name, since, until, days: readParts(days), months: readParts(months) });
    }
  }
  return all;
}

function plus(parts: Map<string, Part>, key: string, more: Part): void {
  const old = parts.get(key) ?? NOTHING;
  parts.set(key, { wattHours: old.wattHours + more.wattHours, ms: old.ms + more.ms, gapMs: old.gapMs + more.gapMs, cloudMs: old.cloudMs + more.cloudMs });
}

function newest(parts: Map<string, Part>, count: number): Map<string, Part> {
  return new Map([...parts].sort(([a], [b]) => (a < b ? -1 : 1)).slice(-count));
}

function toJson(parts: Map<string, Part>): Record<string, number[]> {
  return Object.fromEntries([...parts].map(([key, part]) => [key, [Math.round(part.wattHours * 1000) / 1000, Math.round(part.ms), Math.round(part.cloudMs), Math.round(part.gapMs)]]));
}

/**
 * Keeps the energy of every outlet by day and by month in a file in the Homebridge storage folder.
 * It holds device IDs, names and sums, no keys. New parts are collected first and written now and then.
 */
export class EnergyStore {
  private readonly fresh = new Map<string, Totals>();

  constructor(
    private readonly file: string,
    private readonly onError: (message: string) => void,
  ) {}

  add(deviceId: string, name: string, part: Sums, at: number): void {
    const entry = this.fresh.get(deviceId) ?? { name, since: at - part.ms - part.gapMs, until: at, days: new Map<string, Part>(), months: new Map<string, Part>() };
    entry.name = name;
    entry.until = at;
    const day = dayOf(at);
    plus(entry.days, day, part);
    plus(entry.months, monthOf(day), part);
    this.fresh.set(deviceId, entry);
  }

  /** Adds what is new to the file. If that fails, it is kept for the next time. */
  flush(): void {
    if (this.fresh.size === 0) {
      return;
    }
    if (!canReplace(this.file)) {
      this.onError('the file cannot be read right now');
      return;
    }
    const all = readTotals(this.file);
    for (const [id, entry] of this.fresh) {
      const old = all.get(id) ?? { ...entry, days: new Map<string, Part>(), months: new Map<string, Part>() };
      for (const [day, part] of entry.days) plus(old.days, day, part);
      for (const [month, part] of entry.months) plus(old.months, month, part);
      all.set(id, { name: entry.name, since: Math.min(old.since, entry.since), until: entry.until, days: newest(old.days, DAYS_KEPT), months: newest(old.months, MONTHS_KEPT) });
    }
    const written = writeEntries(this.file, [...all].map(([id, entry]) => [id, { ...entry, days: toJson(entry.days), months: toJson(entry.months) }] as const), this.onError);
    if (written) {
      this.fresh.clear();
    }
  }
}

function sum(parts: Iterable<Part>): Part {
  const all = new Map<string, Part>();
  for (const part of parts) plus(all, '', part);
  return all.get('') ?? NOTHING;
}

/** How exact a sum is, in one word for the user. `expectedMs`: the time that should have been counted. */
function exactness(part: Part, expectedMs: number, language: Language): string {
  if (part.ms < expectedMs * COMPLETE_SHARE) {
    return language === 'de' ? 'mindestens ' : 'at least ';
  }
  const about = language === 'de' ? 'etwa ' : 'about ';
  return part.cloudMs > part.ms * ESTIMATE_SHARE ? about : '';
}

function withCost(text: string, wattHours: number, price: EnergyPrice | undefined, language: Language): string {
  const cost = costText(wattHours, price, language);
  return cost === undefined ? text : `${text}, ${cost}`;
}

function lastDays(totals: Totals, now: number): Part {
  const first = dayOf(now - (RATE_DAYS - 1) * 24 * 3_600_000);
  return sum([...totals.days].filter(([day]) => day >= first).map(([, part]) => part));
}

/** `ms`: the time the estimate comes from. It is told, so that nobody trusts a single day as much as a month. */
function yearLine(wattHours: number, price: EnergyPrice | undefined, ms: number, language: Language): string {
  const kilowattHours = wattHours / 1000;
  const amount = digits(kilowattHours, kilowattHours < 10 ? 1 : 0, language);
  const days = Math.floor(ms / (24 * 3_600_000));
  if (language === 'de') {
    return `${withCost(`So weiter etwa ${amount} kWh im Jahr`, wattHours, price, language)} (aus ${days} ${days === 1 ? 'Tag' : 'Tagen'})`;
  }
  return `${withCost(`At this rate about ${amount} kWh a year`, wattHours, price, language)} (based on ${days} ${days === 1 ? 'day' : 'days'})`;
}

/** The sums for the settings page, the outlet with the highest use first. */
export function energyOverview(file: string, price: EnergyPrice | undefined, now = Date.now(), language: Language = 'en'): EnergyOverview {
  const word = (en: string, de: string): string => (language === 'de' ? de : en);
  const date = new Date(now);
  const today = dayOf(now);
  const thisMonth = new Date(date.getFullYear(), date.getMonth(), 1).getTime();
  const lastMonth = new Date(date.getFullYear(), date.getMonth() - 1, 1).getTime();
  const all = [...readTotals(file).values()].map(totals => {
    const month = totals.months.get(monthOf(today));
    const before = totals.months.get(monthOf(dayOf(lastMonth)));
    const lately = lastDays(totals, now);
    // An outlet that cannot be reached is most likely unplugged, so this time counts as well. Time without Homebridge does not.
    const time = lately.ms + lately.gapMs;
    const watts = time === 0 ? 0 : lately.wattHours / time;
    // Less than a whole day says too little about a year.
    return { totals, month, before, watts, time, year: time < RATE_MIN_MS ? undefined : watts * YEAR_MS, idle: time === 0 };
  }).filter(row => row.month !== undefined || row.before !== undefined);
  // Outlets without any use would only make the list long.
  const used = (part: Part | undefined): boolean => (part?.wattHours ?? 0) >= SHOWN_WATT_HOURS;
  const rows = all.filter(row => used(row.month) || used(row.before)).sort((a, b) => b.watts - a.watts);
  const quiet = all.filter(row => !rows.includes(row));
  const names = (known: boolean): string => quiet.filter(row => ((row.month?.ms ?? 0) + (row.before?.ms ?? 0) > 0) === known).map(row => row.totals.name).sort((a, b) => a.localeCompare(b)).join(', ');
  const others = [[word('Nothing used', 'Nichts verbraucht'), names(true)], [word('Could not be reached', 'Nicht erreichbar'), names(false)]].filter(([, list]) => list !== '').map(([title, list]) => `${title}: ${list}`);
  const line = (label: string, part: Part, expectedMs: number): string => withCost(`${label}: ${exactness(part, expectedMs, language)}${energyText(part.wattHours, language)}`, part.wattHours, price, language);
  const devices = rows.map(({ totals, month, before, year, time }) => ({
    name: totals.name,
    since: totals.since > lastMonth ? totals.since : undefined,
    lines: [
      line(word('Today', 'Heute'), totals.days.get(today) ?? NOTHING, 0),
      line(word('This month', 'Dieser Monat'), month ?? NOTHING, month ? totals.until - Math.max(thisMonth, totals.since) : 0),
      ...(before ? [line(word('Last month', 'Letzter Monat'), before, thisMonth - Math.max(lastMonth, totals.since))] : []),
      ...(year === undefined ? [] : [yearLine(year, price, time, language)]),
    ],
  }));
  if (rows.length < 2) {
    return { devices, total: [], others };
  }
  // An outlet that is no longer used does not stand in the way of the estimate for the others.
  const counted = rows.filter(row => !row.idle);
  const years = counted.map(row => row.year);
  const known = years.filter(year => year !== undefined);
  const together = rows.reduce((sumUp, row) => sumUp + (row.month?.wattHours ?? 0), 0);
  return {
    devices,
    others,
    total: [
      withCost(`${word('This month', 'Dieser Monat')}: ${energyText(together, language)}`, together, price, language),
      ...(known.length > 0 && known.length === years.length ? [yearLine(known.reduce((sumUp, item) => sumUp + item, 0), price, Math.min(...counted.map(row => row.time)), language)] : []),
    ],
  };
}
