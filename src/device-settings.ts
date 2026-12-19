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
