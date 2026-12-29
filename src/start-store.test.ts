import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { StartStore } from './start-store.js';
import type { StartData, StartSecrets } from './start-store.js';
import type { TuyaDevice } from './tuya/types.js';

const KEY = 'k3y-of-the-lamp!';
const secrets: StartSecrets = { accessId: 'access-id', accessKey: 'access-secret', username: 'me@example.org', password: 'pass-word', bridge: '0E:11' };
const device: TuyaDevice = {
  id: 'lamp-id', name: 'Reading lamp', category: 'cz', online: true, productId: 'p', productName: 'Outlet', ownerId: 'owner',
  schema: [{ code: 'switch_1', mode: 'rw', type: 'Boolean', property: {} }],
  status: [{ code: 'switch_1', value: true }],
};
const data = (): StartData => ({ devices: [device], dpIds: new Map([['lamp-id', new Map([['switch_1', 1]])]]), keys: new Map([['lamp-id', KEY]]) });

function withStore(use: (open: (change?: Partial<StartSecrets>) => StartStore, file: string, errors: string[]) => void): void {
  const folder = mkdtempSync(join(tmpdir(), 'tuya-auto-'));
  const errors: string[] = [];
  const file = join(folder, 'start.json');
  try {
    use(change => new StartStore(file, { ...secrets, ...change }, message => { errors.push(message); }), file, errors);
    assert.deepEqual(readdirSync(folder).filter(name => name.endsWith('.tmp')).length, 0);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

test('the next start gets the devices, numbers and keys back, but no old state', () => {
  withStore((open, _file, errors) => {
    assert.equal(open().read(), undefined);
    open().write(data());
    const kept = open().read();
    assert.deepEqual(kept?.devices, [{ ...device, online: false, ownerId: '', status: [] }]);
    assert.equal(kept?.dpIds.get('lamp-id')?.get('switch_1'), 1);
    assert.equal(kept?.keys.get('lamp-id'), KEY);
    assert.equal(errors.length, 0);
  });
});

test('nobody can read the file without the account settings', () => {
  withStore((open, file) => {
    open().write(data());
    const text = readFileSync(file, 'utf8');
    for (const secret of [KEY, Buffer.from(KEY).toString('base64').slice(0, 20), 'lamp', 'switch_1', ...Object.values(secrets)]) {
      assert.equal(text.includes(secret), false, secret);
    }
    assert.equal(statSync(file).mode & 0o077, 0, 'only the user of Homebridge may open it');
    for (const change of [{ accessKey: 'other' }, { password: 'other' }, { accessId: 'other' }, { username: 'other' }, { bridge: 'other' }]) {
      assert.equal(open(change).read(), undefined, JSON.stringify(change));
    }
  });
});

test('a file that was changed is not used', () => {
  withStore((open, file) => {
    open().write(data());
    const text = readFileSync(file, 'utf8');
    const [[id, entry]] = Object.entries(JSON.parse(text) as Record<string, Record<string, string>>) as [[string, Record<string, string>]];
    for (const name of ['salt', 'iv', 'tag', 'data']) {
      const bytes = Buffer.from(entry[name] ?? '', 'base64');
      bytes[0] = (bytes[0] ?? 0) ^ 1;
      writeFileSync(file, JSON.stringify({ [id]: { ...entry, [name]: bytes.toString('base64') } }));
      assert.equal(open().read(), undefined, name);
      writeFileSync(file, JSON.stringify({ [id]: { ...entry, [name]: '' } }));
      assert.equal(open().read(), undefined, `${name} missing`);
    }
    for (const broken of ['{', '[]', JSON.stringify({ [id]: 5 }), JSON.stringify({ [id]: { ...entry, format: 2 } })]) {
      writeFileSync(file, broken);
      assert.equal(open().read(), undefined);
    }
  });
});

test('two bridges with the same account do not disturb each other, and one can remove its part', () => {
  withStore(open => {
    const other = open({ bridge: '0E:22' });
    open().write(data());
    other.write({ ...data(), keys: new Map() });
    assert.equal(open().read()?.keys.size, 1);
    assert.equal(other.read()?.keys.size, 0);
    other.clear();
    assert.equal(other.read(), undefined);
    assert.equal(open().read()?.keys.size, 1);
  });
});

test('the file is only written when something has changed', () => {
  withStore((open, file) => {
    const store = open();
    store.write(data());
    const first = readFileSync(file, 'utf8');
    store.write(data());
    assert.equal(readFileSync(file, 'utf8'), first);
    store.write({ ...data(), keys: new Map([['lamp-id', 'another-key-1234']]) });
    assert.notEqual(readFileSync(file, 'utf8'), first);
    assert.equal(open().read()?.keys.get('lamp-id'), 'another-key-1234');
  });
});

test('data that could not be saved is written the next time', () => {
  withStore((_open, file, errors) => {
    const later = join(file, '..', 'later');
    const store = new StartStore(join(later, 'start.json'), secrets, message => { errors.push(message); });
    store.write(data());
    assert.equal(errors.length, 1);
    mkdirSync(later);
    store.write(data());
    assert.equal(store.read()?.keys.get('lamp-id'), KEY);
  });
});
