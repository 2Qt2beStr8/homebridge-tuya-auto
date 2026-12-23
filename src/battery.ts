const BATTERY_LEVEL_BY_STATE: Record<string, number> = { low: 10, middle: 50, high: 100 };

/** Keeps a numeric battery reading within HomeKit's percentage range. */
export function normalizeBatteryLevel(value: number | undefined): number | undefined {
  return value === undefined ? undefined : Math.min(100, Math.max(0, Math.round(value)));
}

/** Converts Tuya's qualitative battery state to a percentage when no numeric level exists. */
export function batteryLevelFromState(state: string | undefined): number | undefined {
  return state === undefined ? undefined : BATTERY_LEVEL_BY_STATE[state];
}
