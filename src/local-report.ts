/** When the device last reported each data point over the local connection. */
export class ReportLog {
  private readonly times = new Map<string, Map<string, number>>();

  /** Notes that the device reported these data points at this time. A report counts even if the value did not change. */
  record(deviceId: string, codes: Iterable<string>, at: number): void {
    let device = this.times.get(deviceId);
    if (!device) {
      device = new Map<string, number>();
      this.times.set(deviceId, device);
    }
    for (const code of codes) {
      device.set(code, at);
    }
  }

  /** Removes all report history for a device that has left the account. */
  forget(deviceId: string): void {
    this.times.delete(deviceId);
  }

  /** True if the device reported exactly this data point after the given time. A report of other data points does not count. */
  reportedSince(deviceId: string, code: string, since: number): boolean {
    const at = this.times.get(deviceId)?.get(code);
    return at !== undefined && at > since;
  }
}
