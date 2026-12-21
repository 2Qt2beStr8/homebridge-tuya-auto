/** Runs the task once for calls with the same key that overlap in time. Later calls get the result of the first one. */
export function coalesce<T>(running: Map<string, Promise<T>>, key: string, task: () => Promise<T>): Promise<T> {
  const existing = running.get(key);
  if (existing) {
    return existing;
  }
  const promise = task().finally(() => {
    running.delete(key);
  });
  running.set(key, promise);
  return promise;
}
