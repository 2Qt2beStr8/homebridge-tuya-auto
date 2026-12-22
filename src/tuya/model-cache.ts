/** After a failed read of the thing model, the plugin waits this long before it asks again. */
export const MODEL_RETRY_MS = 600_000;

/**
 * True if the thing model of a device has to be read now.
 * A model that was read successfully is kept. A failed read is tried again after a while, so a short problem
 * with the Tuya Cloud does not cost the pump its run time until the next restart.
 */
export function shouldReadModel(done: boolean, failedAt: number | undefined, now: number): boolean {
  if (done) {
    return false;
  }
  if (failedAt === undefined) {
    return true;
  }
  return now - failedAt >= MODEL_RETRY_MS;
}
