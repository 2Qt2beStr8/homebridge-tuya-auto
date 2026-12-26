import { minutesSetting } from './left-on.js';

export interface DeviceSetting {
  /** Device ID from the Tuya app. An entry with an ID matches this device only, whatever its name is. */
  id?: string;
  name?: string;
  shownThrough?: 'homekit' | 'matter';
  shownAs?: 'switch' | 'valve';
  /** Two sensors tell whether the appliance behind the outlet is running and when it has finished. */
  appliance?: boolean;
  applianceWatts?: number;
  applianceMinutes?: number;
  /** Switches the outlet off this long after the appliance has finished. */
  standbyOffMinutes?: number;
  /** The outlet was left on: tell it after this time, or switch it off as well. */
  maxOnMinutes?: number;
  maxOnAction?: 'tell' | 'off';
  /** The appliance should always run, for example a freezer. It is told if it uses no power for this long. */
  alwaysOnMinutes?: number;
  /** Only tell it, or also switch the outlet on again if somebody has switched it off. */
  alwaysOnAction?: 'tell' | 'on';
}

/** True if the plugin has to watch this outlet, so that it gets sensors of its own. */
export function wantsWatch(setting: DeviceSetting | undefined): boolean {
  return setting?.appliance === true || minutesSetting(setting?.maxOnMinutes) !== undefined || minutesSetting(setting?.alwaysOnMinutes) !== undefined;
}

export interface DeviceInfo {
  id?: string;
  name: string;
  isOutlet: boolean;
}

export interface SettingProblem {
  /** What the entry is called in messages: its name, or its ID if it has no name. An empty entry is called by its position, for example #2. */
  name: string;
  reason: 'unknown' | 'not-outlet' | 'empty';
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

function entryId(entry: DeviceSetting): string {
  return typeof entry.id === 'string' ? entry.id.trim().toLowerCase() : '';
}

function entryLabel(entry: DeviceSetting): string {
  const name = typeof entry.name === 'string' ? entry.name.trim() : '';
  return name !== '' ? name : typeof entry.id === 'string' ? entry.id.trim() : '';
}

/**
 * Finds the entry of a device. An entry with a device ID matches by that ID only,
 * so it keeps working after the device is renamed. An entry without an ID matches by name.
 */
export function findSetting(settings: DeviceSetting[] | undefined, deviceName: string, deviceId?: string): DeviceSetting | undefined {
  const id = deviceId?.trim().toLowerCase() ?? '';
  const wanted = normalizeName(deviceName);
  return settings?.find(item => {
    const own = entryId(item);
    if (own !== '') {
      return own === id;
    }
    return typeof item.name === 'string' && normalizeName(item.name) === wanted;
  });
}

/** Names of Matter entries that match no device, for example after a device was renamed in the Tuya app. */
export function unmatchedMatterEntries(settings: DeviceSetting[] | undefined, devices: { id?: string; name: string }[]): string[] {
  const result: string[] = [];
  for (const entry of settings ?? []) {
    const label = entryLabel(entry);
    if (entry.shownThrough === 'matter' && label !== '' && !devices.some(device => findSetting([entry], device.name, device.id))) {
      result.push(label);
    }
  }
  return result;
}

/** Warning for an outlet that stays in Matter although no entry has its name any more. */
export function carryOverMessage(deviceName: string, unmatched: string[]): string {
  const [only] = unmatched;
  if (unmatched.length === 1 && only !== undefined) {
    return `${deviceName}: the Single devices entry "${only}" matches no device, so this outlet stays in Matter. It was probably renamed in the Tuya app. Change the entry to "${deviceName}" to remove this warning.`;
  }
  const list = unmatched.map(name => `"${name}"`).join(', ');
  return `${deviceName}: no Single devices entry has this name, so this outlet stays in Matter. It was probably renamed in the Tuya app. Entries that match no device: ${list}. Change the entry of this outlet to "${deviceName}" to remove this warning.`;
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
  let orphans = unmatchedMatterEntries(settings, devices).length;
  const result = new Map<string, Placement>();
  for (const device of devices) {
    if (!device.isOutlet) {
      result.set(device.id, { matter: false, carriedOver: false });
      continue;
    }
    const entry = findSetting(settings, device.name, device.id);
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

/** An entry with neither a name nor a device ID can match no device. It is reported by its position, counted from 1. */
export function checkSettings(settings: DeviceSetting[] | undefined, devices: DeviceInfo[]): SettingProblem[] {
  const problems: SettingProblem[] = [];
  for (const [index, entry] of (settings ?? []).entries()) {
    const label = entryLabel(entry);
    if (!label) {
      problems.push({ name: `#${index + 1}`, reason: 'empty' });
      continue;
    }
    const device = devices.find(item => findSetting([entry], item.name, item.id));
    if (!device) {
      problems.push({ name: label, reason: 'unknown' });
    } else if (entry.shownThrough === 'matter' && !device.isOutlet) {
      problems.push({ name: label, reason: 'not-outlet' });
    }
  }
  return problems;
}
