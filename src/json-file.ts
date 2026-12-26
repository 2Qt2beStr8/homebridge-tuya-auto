import { readFileSync, renameSync, writeFileSync } from 'node:fs';

/** The entries of a small JSON file. A missing or damaged file has none, the next write creates it again. */
export function readEntries(file: string): [string, unknown][] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? Object.entries(parsed) : [];
  } catch {
    return [];
  }
}

/** False if the file exists but cannot be read right now. Then it must not be written, because everything in it would be lost. */
export function canReplace(file: string): boolean {
  try {
    readFileSync(file);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

/** Writes to a second file first and then swaps them, so a power cut never leaves half a file. True if it worked. */
export function writeEntries(file: string, entries: Iterable<readonly [string, unknown]>, onError: (message: string) => void): boolean {
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(Object.fromEntries(entries), null, 2), { mode: 0o600 });
    renameSync(temporary, file);
    return true;
  } catch (error) {
    onError(error instanceof Error ? error.message : String(error));
    return false;
  }
}
