import type { API, Characteristic, CharacteristicValue, PlatformAccessory, Service } from 'homebridge';
import type { Capability } from '../engine/classify.js';
import type { Log, TuyaApi } from '../tuya/api.js';
import type { SchemaEntry } from '../tuya/types.js';
import type { Delivery } from '../valve-shutdown.js';

export type Value = string | number | boolean;
export type Of<K extends Capability['kind']> = Extract<Capability, { kind: K }>;
export type Read = () => CharacteristicValue | undefined;

/** What the parts of an accessory that live in their own files need from the accessory itself. */
export interface AccessoryContext {
  readonly api: API;
  readonly cloud: TuyaApi;
  readonly log: Log;
  readonly accessory: PlatformAccessory;
  readonly Service: typeof Service;
  readonly Characteristic: typeof Characteristic;
  readonly deviceId: string;
  readonly schema: SchemaEntry[];
  /** The current name of the device. It changes when the device is renamed. */
  readonly name: string;
  /** False while the Tuya Cloud reports the device as offline. */
  readonly online: boolean;
  /** The last known value of every data point, including values that the plugin has just sent. */
  readonly values: Map<string, Value>;
  /** Called after every state update from Tuya, to push new values to the Home app. */
  readonly updaters: (() => void)[];
  label(code: string): string;
  flag(code: string): boolean | undefined;
  command(code: string, value: Value, options?: { force?: boolean; optimistic?: boolean; proceed?: () => boolean }): Promise<Delivery>;
  bind(characteristic: Characteristic, read: Read, write?: (value: CharacteristicValue) => Promise<void>): void;
}
