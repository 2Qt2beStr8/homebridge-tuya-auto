import type { Range } from './engine/classify.js';

/** Converts a device reading into a bounded 0–1 fraction of its schema range. */
export function rangeFraction(value: number | undefined, range: Range): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const span = range.max - range.min;
  return span <= 0 ? 0 : Math.min(1, Math.max(0, (value - range.min) / span));
}

/** Converts a bounded 0–1 fraction back into the device's raw scaled value. */
export function rangeRawValue(range: Range, fraction: number): number {
  const clamped = Math.min(1, Math.max(0, fraction));
  return Math.round((range.min + clamped * (range.max - range.min)) * range.divisor);
}
