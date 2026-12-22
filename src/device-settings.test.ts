import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { carryOverMessage, checkSettings, findSetting, placeOutlets, unmatchedMatterEntries, wantsMatter } from './device-settings.js';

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

  it('accepts valid entries', () => {
    assert.deepEqual(checkSettings([{ name: 'ventilator', shownThrough: 'matter' }, { name: 'Pumpe', shownThrough: 'homekit' }], devices), []);
  });

  it('reports entries with neither a name nor an ID by their position', () => {
    const settings = [{ name: 'ventilator', shownThrough: 'matter' as const }, { name: ' ' }, { shownThrough: 'matter' as const }, {}, { name: 'Pumpe', shownThrough: 'homekit' as const }];
    assert.deepEqual(checkSettings(settings, devices), [
      { name: '#2', reason: 'empty' },
      { name: '#3', reason: 'empty' },
      { name: '#4', reason: 'empty' },
    ]);
  });

  it('counts an entry with only spaces in the name and the ID as empty', () => {
    assert.deepEqual(checkSettings([{ id: '  ', name: '' }], devices), [{ name: '#1', reason: 'empty' }]);
  });

  it('reports nothing without entries', () => {
    assert.deepEqual(checkSettings(undefined, devices), []);
    assert.deepEqual(checkSettings([], devices), []);
  });
});

describe('unmatchedMatterEntries', () => {
  it('lists Matter entries that match no device', () => {
    const settings = [{ name: ' Alt ', shownThrough: 'matter' as const }, { name: 'Neu', shownThrough: 'matter' as const }];
    assert.deepEqual(unmatchedMatterEntries(settings, [{ name: 'neu' }, { name: 'Pumpe' }]), ['Alt']);
  });

  it('ignores HomeKit entries, empty names and missing settings', () => {
    const settings = [{ name: 'Alt', shownThrough: 'homekit' as const }, { name: ' ', shownThrough: 'matter' as const }, { shownThrough: 'matter' as const }];
    assert.deepEqual(unmatchedMatterEntries(settings, [{ name: 'Neu' }]), []);
    assert.deepEqual(unmatchedMatterEntries(undefined, [{ name: 'Neu' }]), []);
  });
});

describe('carryOverMessage', () => {
  it('names the entry when exactly one entry matches no device', () => {
    assert.equal(
      carryOverMessage('Neu', ['Alt']),
      'Neu: the Single devices entry "Alt" matches no device, so this outlet stays in Matter. It was probably renamed in the Tuya app. Change the entry to "Neu" to remove this warning.',
    );
  });

  it('lists all entries when several match no device', () => {
    assert.equal(
      carryOverMessage('Neu', ['Alt', 'Alt 2']),
      'Neu: no Single devices entry has this name, so this outlet stays in Matter. It was probably renamed in the Tuya app. Entries that match no device: "Alt", "Alt 2". Change the entry of this outlet to "Neu" to remove this warning.',
    );
  });
});

describe('placeOutlets', () => {
  const renamed = { id: '1', name: 'Neu', isOutlet: true, wasMatter: true };

  it('keeps a renamed outlet in Matter while an entry matches no device', () => {
    const result = placeOutlets([{ name: 'Alt', shownThrough: 'matter' }], false, [renamed]);
    assert.deepEqual(result.get('1'), { matter: true, carriedOver: true });
  });

  it('moves the outlet to HomeKit when no entry is left over', () => {
    assert.deepEqual(placeOutlets([], false, [renamed]).get('1'), { matter: false, carriedOver: false });
    assert.deepEqual(placeOutlets(undefined, false, [renamed]).get('1'), { matter: false, carriedOver: false });
  });

  it('does not move an outlet to Matter that was not in Matter before', () => {
    const result = placeOutlets([{ name: 'Alt', shownThrough: 'matter' }], false, [{ ...renamed, wasMatter: false }]);
    assert.deepEqual(result.get('1'), { matter: false, carriedOver: false });
  });

  it('lets an entry that matches the new name win', () => {
    const settings = [{ name: 'Neu', shownThrough: 'homekit' as const }, { name: 'Alt', shownThrough: 'matter' as const }];
    assert.deepEqual(placeOutlets(settings, false, [renamed]).get('1'), { matter: false, carriedOver: false });
  });

  it('keeps as many outlets as there are unmatched entries', () => {
    const devices = [renamed, { id: '2', name: 'Neu 2', isOutlet: true, wasMatter: true }];
    const result = placeOutlets([{ name: 'Alt', shownThrough: 'matter' }], false, devices);
    assert.deepEqual(result.get('1'), { matter: true, carriedOver: true });
    assert.deepEqual(result.get('2'), { matter: false, carriedOver: false });
  });

  it('ignores unmatched entries that are set to HomeKit', () => {
    assert.deepEqual(placeOutlets([{ name: 'Alt', shownThrough: 'homekit' }], false, [renamed]).get('1'), { matter: false, carriedOver: false });
  });

  it('uses the general setting for all outlets', () => {
    assert.deepEqual(placeOutlets([], true, [renamed]).get('1'), { matter: true, carriedOver: false });
  });

  it('never places devices that are not outlets in Matter', () => {
    const result = placeOutlets([{ name: 'Alt', shownThrough: 'matter' }], true, [{ id: '3', name: 'Pumpe', isOutlet: false, wasMatter: true }]);
    assert.deepEqual(result.get('3'), { matter: false, carriedOver: false });
  });
});

describe('entries with a device ID', () => {
  const devices = [{ id: 'abc123', name: 'Neuer Name', isOutlet: true, wasMatter: false }];

  it('finds the device by its ID, whatever the name is', () => {
    const settings = [{ id: 'ABC123 ', name: 'Alter Name', shownThrough: 'matter' as const }];
    assert.equal(findSetting(settings, 'Neuer Name', 'abc123'), settings[0]);
    assert.equal(wantsMatter(settings, false, 'Neuer Name', 'abc123'), true);
  });

  it('does not match another device with the same name', () => {
    const settings = [{ id: 'abc123', name: 'Lampe', shownThrough: 'matter' as const }];
    assert.equal(findSetting(settings, 'Lampe', 'other'), undefined);
  });

  it('works with an ID and no name', () => {
    const settings = [{ id: 'abc123', shownThrough: 'matter' as const }];
    assert.equal(wantsMatter(settings, false, 'Neuer Name', 'abc123'), true);
    assert.deepEqual(checkSettings(settings, devices), []);
    assert.deepEqual(unmatchedMatterEntries(settings, devices), []);
    assert.equal(placeOutlets(settings, false, devices).get('abc123')?.matter, true);
  });

  it('reports an ID that matches no device, with the name if there is one', () => {
    assert.deepEqual(checkSettings([{ id: 'zzz', name: 'Lampe' }], devices), [{ name: 'Lampe', reason: 'unknown' }]);
    assert.deepEqual(checkSettings([{ id: 'zzz' }], devices), [{ name: 'zzz', reason: 'unknown' }]);
  });

  it('keeps matching entries without an ID by name', () => {
    assert.equal(findSetting([{ name: ' neuer name' }], 'Neuer Name', 'abc123')?.name, ' neuer name');
  });
});
