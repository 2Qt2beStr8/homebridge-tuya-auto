import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pruneServices, serviceKey } from './service-prune.js';

test('prunes services that are no longer part of the device classification', () => {
  const active = { UUID: 'switch', subtype: 'switch_1' };
  const stale = { UUID: 'fan', subtype: undefined };
  const accessory = {
    services: [{ UUID: 'information', subtype: undefined }, active, stale],
    removeService(service: { UUID: string; subtype?: string }) {
      this.services = this.services.filter(item => item !== service);
    },
  };
  const keep = new Set([serviceKey('information'), serviceKey('switch', 'switch_1')]);

  pruneServices(accessory, keep);

  assert.deepEqual(accessory.services, [{ UUID: 'information', subtype: undefined }, active]);
});
