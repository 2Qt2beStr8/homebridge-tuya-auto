/** The settings of one device that matter for the local connection. */
export interface LocalEntry {
  localIp?: string;
  localKey?: string;
}

export type LocalPlan =
  /** No local connection for this device. */
  | { kind: 'none' }
  /** The entry has a local key that is not usable. The device stays on the cloud. */
  | { kind: 'invalid-key' }
  /** Read the key from the Tuya Cloud. With an IP address the connection starts at once, without one the plugin looks for the device. */
  | { kind: 'cloud-key'; ip: string | undefined }
  /** The key is known. With an IP address the connection starts at once, without one the plugin looks for the device. */
  | { kind: 'link'; ip: string | undefined; key: string };

export interface LocalInput {
  entry: LocalEntry | undefined;
  /** The setting "local connection for all devices". */
  everyDevice: boolean;
  /** True for devices that are switched locally: outlets and switches. */
  linkable: boolean;
  keyValid: (key: string) => boolean;
}

function clean(value: string | undefined): string | undefined {
  const text = value?.trim();
  return text === undefined || text === '' ? undefined : text;
}

/** Decides how a device gets its local connection. The entry of the device always wins over the setting for all devices. */
export function planLocal(input: LocalInput): LocalPlan {
  const ip = clean(input.entry?.localIp);
  const key = clean(input.entry?.localKey);
  if (ip === undefined && key === undefined) {
    return input.everyDevice && input.linkable ? { kind: 'cloud-key', ip: undefined } : { kind: 'none' };
  }
  if (key === undefined) {
    return { kind: 'cloud-key', ip };
  }
  if (!input.keyValid(key)) {
    return { kind: 'invalid-key' };
  }
  return { kind: 'link', ip, key };
}
