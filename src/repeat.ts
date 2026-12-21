/** How long a command that repeats the one before is ignored. The Home app can send the same switch command again right after the first one. */
export const REPEAT_MS = 5_000;

export interface LastCommand {
  on: boolean;
  at: number;
}

/** True if the command goes in the same direction as the last one and follows it within a few seconds. */
export function isRepeatedCommand(last: LastCommand | undefined, on: boolean, now: number): boolean {
  if (last === undefined || last.on !== on) {
    return false;
  }
  const age = now - last.at;
  return age >= 0 && age < REPEAT_MS;
}
