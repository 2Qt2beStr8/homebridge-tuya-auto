import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { planLocal } from './local-plan.js';
import type { LocalEntry, LocalPlan } from './local-plan.js';

const KEY = '0123456789abcdef';
const valid = (key: string): boolean => key.length === 16;

function plan(entry: LocalEntry | undefined, everyDevice: boolean, linkable: boolean): LocalPlan {
  return planLocal({ entry, everyDevice, linkable, keyValid: valid });
}

describe('planLocal without an entry', () => {
  it('does nothing if the setting for all devices is off', () => {
    assert.deepEqual(plan(undefined, false, true), { kind: 'none' });
    assert.deepEqual(plan(undefined, false, false), { kind: 'none' });
  });

  it('reads the key from the cloud for an outlet or a switch if the setting for all devices is on', () => {
    assert.deepEqual(plan(undefined, true, true), { kind: 'cloud-key', ip: undefined });
  });

  it('does nothing for a sensor or another device, also if the setting for all devices is on', () => {
    assert.deepEqual(plan(undefined, true, false), { kind: 'none' });
  });

  it('treats empty texts and spaces like no entry', () => {
    assert.deepEqual(plan({}, true, true), { kind: 'cloud-key', ip: undefined });
    assert.deepEqual(plan({ localIp: '', localKey: '' }, false, true), { kind: 'none' });
    assert.deepEqual(plan({ localIp: '  ', localKey: ' ' }, true, false), { kind: 'none' });
  });
});

describe('planLocal with an IP address only', () => {
  it('reads the key from the cloud and keeps the IP address', () => {
    assert.deepEqual(plan({ localIp: '192.168.178.21' }, false, true), { kind: 'cloud-key', ip: '192.168.178.21' });
  });

  it('does not need the setting for all devices and does not look at the kind of device', () => {
    assert.deepEqual(plan({ localIp: '192.168.178.21' }, false, false), { kind: 'cloud-key', ip: '192.168.178.21' });
    assert.deepEqual(plan({ localIp: '192.168.178.21' }, true, false), { kind: 'cloud-key', ip: '192.168.178.21' });
  });

  it('removes spaces around the IP address', () => {
    assert.deepEqual(plan({ localIp: ' 192.168.178.21 ', localKey: ' ' }, false, true), { kind: 'cloud-key', ip: '192.168.178.21' });
  });
});

describe('planLocal with a key', () => {
  it('connects with key and IP address', () => {
    assert.deepEqual(plan({ localIp: '192.168.178.21', localKey: KEY }, false, true), { kind: 'link', ip: '192.168.178.21', key: KEY });
  });

  it('looks for the device in the network if there is no IP address', () => {
    assert.deepEqual(plan({ localKey: KEY }, false, false), { kind: 'link', ip: undefined, key: KEY });
    assert.deepEqual(plan({ localIp: ' ', localKey: KEY }, true, true), { kind: 'link', ip: undefined, key: KEY });
  });

  it('removes spaces around the key and checks the key without them', () => {
    const seen: string[] = [];
    const result = planLocal({
      entry: { localIp: '192.168.178.21', localKey: ` ${KEY} ` },
      everyDevice: false,
      linkable: true,
      keyValid: key => {
        seen.push(key);
        return true;
      },
    });
    assert.deepEqual(result, { kind: 'link', ip: '192.168.178.21', key: KEY });
    assert.deepEqual(seen, [KEY]);
  });

  it('skips a key that is not usable, with or without an IP address', () => {
    assert.deepEqual(plan({ localIp: '192.168.178.21', localKey: 'short' }, false, true), { kind: 'invalid-key' });
    assert.deepEqual(plan({ localKey: 'short' }, true, true), { kind: 'invalid-key' });
  });

  it('does not ask for the key of the cloud if the entry has a key', () => {
    assert.equal(plan({ localKey: KEY }, true, true).kind, 'link');
    assert.equal(plan({ localKey: 'short' }, true, true).kind, 'invalid-key');
  });
});
