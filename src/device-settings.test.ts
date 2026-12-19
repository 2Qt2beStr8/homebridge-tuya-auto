import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkSettings, wantsMatter } from './device-settings.js';

describe('wantsMatter', () => {
  it('uses the general setting without an entry', () => {
    assert.equal(wantsMatter(undefined, false, 'Ventilator'), false);
    assert.equal(wantsMatter([], true, 'Ventilator'), true);
  });

  it('lets an entry override the general setting', () => {
    const settings = [{ name: 'Ventilator', shownThrough: 'matter' as const }];
    assert.equal(wantsMatter(settings, false, 'Ventilator'), true);
    assert.equal(wantsMatter(settings, false, 'Lampe'), false);
    assert.equal(wantsMatter([{ name: 'Ventilator', shownThrough: 'homekit' as const }], true, 'Ventilator'), false);
  });

  it('ignores case and surrounding spaces', () => {
    assert.equal(wantsMatter([{ name: '  ventilator ', shownThrough: 'matter' as const }], false, 'Ventilator'), true);
  });
});

describe('checkSettings', () => {
  const devices = [
    { name: 'Ventilator', isOutlet: true },
    { name: 'Pumpe', isOutlet: false },
  ];

  it('reports unknown names', () => {
    assert.deepEqual(checkSettings([{ name: 'Ventilatr', shownThrough: 'matter' }], devices), [{ name: 'Ventilatr', reason: 'unknown' }]);
  });

  it('reports Matter for devices that are not outlets', () => {
    assert.deepEqual(checkSettings([{ name: 'Pumpe', shownThrough: 'matter' }], devices), [{ name: 'Pumpe', reason: 'not-outlet' }]);
  });

  it('accepts valid entries and skips empty names', () => {
    assert.deepEqual(checkSettings([{ name: 'ventilator', shownThrough: 'matter' }, { name: ' ' }, { shownThrough: 'matter' }, { name: 'Pumpe', shownThrough: 'homekit' }], devices), []);
  });
});
