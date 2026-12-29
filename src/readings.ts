export type ReadingKind = 'power' | 'voltage' | 'current';

/**
 * Tuya outlets often do not report a final 0 after they are switched off,
 * so the last power and current value would stay. An outlet that is off
 * draws nothing. Voltage stays as reported because it is present at the plug.
 */
export function effectiveReading(kind: ReadingKind, reported: number | undefined, switchedOff: boolean): number | undefined {
  if (switchedOff && kind !== 'voltage') {
    return 0;
  }
  return reported;
}

export function isSwitchedOff(states: (boolean | undefined)[]): boolean {
  return states.length > 0 && states.every(state => state === false);
}

/**
 * After an outlet is switched on, the stored power or current value can be old,
 * for example the 0 from the time it was off. It counts as a new value once it
 * differs from the value that was stored at switch-on.
 */
export function isNewReading(old: unknown, current: unknown): boolean {
  return current !== undefined && current !== old;
}

/** The power of an outlet in watts. Undefined while it is not known. An outlet that is off uses nothing, whatever its last reading says. */
export function outletPower(
  state: { online: boolean; status: readonly { code: string; value: unknown }[] },
  switches: readonly string[],
  power: { code: string; divisor: number },
): number | undefined {
  if (!state.online) {
    return undefined;
  }
  const value = (code: string): unknown => state.status.find(item => item.code === code)?.value;
  const states = switches.map(value).map(item => (typeof item === 'boolean' ? item : undefined));
  const raw = value(power.code);
  return effectiveReading('power', typeof raw === 'number' ? raw / power.divisor : undefined, isSwitchedOff(states));
}
