export interface Hsv {
  h: number;
  s: number;
  v: number;
}

/** Parses Tuya's serialized HSV value without changing or normalizing its components. */
export function parseHsv(raw: string | undefined): Hsv | undefined {
  if (raw === undefined) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return undefined;
    }
    const { h, s, v } = parsed as Record<string, unknown>;
    return typeof h === 'number' && typeof s === 'number' && typeof v === 'number'
      ? { h, s, v }
      : undefined;
  } catch {
    return undefined;
  }
}
