import { readEntries, writeEntries } from './json-file.js';
import type { Run } from './run-meter.js';
import type { Language } from './language.js';
import { amountText, costText, durationText, energyText } from './run-text.js';
import type { EnergyPrice } from './run-text.js';

/** Runs that are kept for every device. */
export const RUNS_KEPT = 20;
export const RUN_FILE = 'tuya-auto-runs.json';

interface DeviceRuns {
  name: string;
  /** Newest first. */
  runs: Run[];
}

/** What the settings page shows for one appliance. */
export interface RunOverview {
  name: string;
  average: string | undefined;
  runs: { start: number; text: string }[];
}

function isRun(value: unknown): value is Run {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { start, ms, wattHours, complete, estimate } = value as Record<string, unknown>;
  return [start, ms, wattHours].every(item => typeof item === 'number' && Number.isFinite(item) && item >= 0) && typeof complete === 'boolean' && typeof estimate === 'boolean';
}

function readRuns(file: string): Map<string, DeviceRuns> {
  const all = new Map<string, DeviceRuns>();
  for (const [id, value] of readEntries(file)) {
    const { name, runs } = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
    if (typeof name === 'string' && Array.isArray(runs)) {
      all.set(id, { name, runs: runs.filter(isRun) });
    }
  }
  return all;
}

/**
 * Keeps the last runs of the watched appliances in a small file in the Homebridge storage folder.
 * It holds device IDs, names and runs, no keys. It never leaves the computer.
 */
export class RunStore {
  constructor(
    private readonly file: string,
    private readonly onError: (message: string) => void,
  ) {}

  /** The file is read every time, because another bridge with this plugin may have written to it. */
  add(deviceId: string, name: string, run: Run): void {
    const all = readRuns(this.file);
    const rounded = { ...run, ms: Math.round(run.ms), wattHours: Math.round(run.wattHours * 1000) / 1000 };
    all.set(deviceId, { name, runs: [rounded, ...(all.get(deviceId)?.runs ?? [])].slice(0, RUNS_KEPT) });
    writeEntries(this.file, all, this.onError);
  }
}

function describeRun(run: Run, price: EnergyPrice | undefined, language: Language): string {
  const cost = costText(run.wattHours, price, language);
  return [durationText(run.ms), amountText(run, language), ...(cost === undefined ? [] : [cost])].join(', ');
}

/** The runs for the settings page. The average leaves out runs that were not measured completely. */
export function runOverview(file: string, price: EnergyPrice | undefined, language: Language = 'en'): RunOverview[] {
  return [...readRuns(file).values()]
    .filter(device => device.runs.length > 0)
    .sort((a, b) => (b.runs[0]?.start ?? 0) - (a.runs[0]?.start ?? 0))
    .map(({ name, runs }) => {
      const complete = runs.filter(run => run.complete);
      const mean = complete.reduce((sum, run) => sum + run.wattHours, 0) / complete.length;
      const cost = complete.length > 1 ? costText(mean, price, language) : undefined;
      return {
        name,
        average: complete.length > 1 ? `${language === 'de' ? `Mittel aus ${complete.length} Läufen` : `Average of ${complete.length} runs`}: ${energyText(mean, language)}${cost === undefined ? '' : `, ${cost}`}` : undefined,
        runs: runs.map(run => ({ start: run.start, text: describeRun(run, price, language) })),
      };
    });
}
