export interface DeviceSetting {
  name?: string;
  shownThrough?: 'homekit' | 'matter';
}

export interface DeviceInfo {
  name: string;
  isOutlet: boolean;
}

export interface SettingProblem {
  name: string;
  reason: 'unknown' | 'not-outlet';
}

export interface PlacementDevice {
  id: string;
  name: string;
  isOutlet: boolean;
  wasMatter: boolean;
}

export interface Placement {
  matter: boolean;
  carriedOver: boolean;
}

export function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

export function findSetting(settings: DeviceSetting[] | undefined, deviceName: string): DeviceSetting | undefined {
  const wanted = normalizeName(deviceName);
  return settings?.find(item => typeof item.name === 'string' && normalizeName(item.name) === wanted);
}

export function wantsMatter(settings: DeviceSetting[] | undefined, allOutlets: boolean, deviceName: string): boolean {
  const entry = findSetting(settings, deviceName);
  if (entry?.shownThrough) {
    return entry.shownThrough === 'matter';
  }
  return allOutlets;
}

/**
 * Decides for every outlet whether it is shown through Matter.
 * An outlet that was shown through Matter before, and whose name no longer matches an entry,
 * stays in Matter as long as a Matter entry exists that matches no device. That is the case
 * after the device was renamed in the Tuya app. Moving it back to HomeKit would remove its
 * rooms and automations in the Home app.
 */
export function placeOutlets(
  settings: DeviceSetting[] | undefined,
  allOutlets: boolean,
  devices: PlacementDevice[],
): Map<string, Placement> {
  const names = new Set(devices.map(device => normalizeName(device.name)));
  let orphans = (settings ?? []).filter(
    entry => entry.shownThrough === 'matter' && typeof entry.name === 'string' && entry.name.trim() !== '' && !names.has(normalizeName(entry.name)),
  ).length;
  const result = new Map<string, Placement>();
  for (const device of devices) {
    if (!device.isOutlet) {
      result.set(device.id, { matter: false, carriedOver: false });
      continue;
    }
    const entry = findSetting(settings, device.name);
    if (entry?.shownThrough) {
      result.set(device.id, { matter: entry.shownThrough === 'matter', carriedOver: false });
    } else if (allOutlets) {
      result.set(device.id, { matter: true, carriedOver: false });
    } else if (device.wasMatter && orphans > 0) {
      orphans -= 1;
      result.set(device.id, { matter: true, carriedOver: true });
    } else {
      result.set(device.id, { matter: false, carriedOver: false });
    }
  }
  return result;
}

export function checkSettings(settings: DeviceSetting[] | undefined, devices: DeviceInfo[]): SettingProblem[] {
  const problems: SettingProblem[] = [];
  for (const entry of settings ?? []) {
    const name = entry.name?.trim();
    if (!name) {
      continue;
    }
    const wanted = normalizeName(name);
    const device = devices.find(item => normalizeName(item.name) === wanted);
    if (!device) {
      problems.push({ name, reason: 'unknown' });
    } else if (entry.shownThrough === 'matter' && !device.isOutlet) {
      problems.push({ name, reason: 'not-outlet' });
    }
  }
  return problems;
}
