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
