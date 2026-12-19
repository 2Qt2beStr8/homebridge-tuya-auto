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
