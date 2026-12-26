import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ProtocolStore } from './protocol-store.js';

function withFolder(run: (folder: string) => void): void {
  const folder = mkdtempSync(join(tmpdir(), 'tuya-auto-'));
  try {
    run(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

void test('the protocol of a device is known after a restart, also with a second bridge, until the device is removed', () => {
  withFolder(folder => {
    const file = join(folder, 'protocols.json');
    const errors: string[] = [];
    const open = (): ProtocolStore => new ProtocolStore(file, message => { errors.push(message); });
    const first = open();
    const second = open();
    assert.equal(first.get('a'), undefined);
    first.set('a', { version: '3.5', plain: false });
    second.set('b', { version: '3.3', plain: true });
    assert.deepEqual(open().get('a'), { version: '3.5', plain: false });
    assert.deepEqual(open().get('b'), { version: '3.3', plain: true });
    first.forget('a');
    assert.equal(open().get('a'), undefined);
    assert.deepEqual(open().get('b'), { version: '3.3', plain: true });
    assert.deepEqual(readdirSync(folder), ['protocols.json'], 'no temporary file is left');
    assert.deepEqual(errors, []);
  });
});

void test('an unchanged protocol is not written again', () => {
  withFolder(folder => {
    const file = join(folder, 'protocols.json');
    const store = new ProtocolStore(file, () => undefined);
    store.set('a', { version: '3.4', plain: false });
    writeFileSync(file, `${readFileSync(file, 'utf8')}\n`);
    const before = readFileSync(file, 'utf8');
    store.set('a', { version: '3.4', plain: false });
    store.forget('unknown');
    assert.equal(readFileSync(file, 'utf8'), before);
  });
});

void test('a damaged file, a wrong entry and a folder that cannot be written do no harm', () => {
  withFolder(folder => {
    const file = join(folder, 'protocols.json');
    const errors: string[] = [];
    const store = new ProtocolStore(file, message => { errors.push(message); });
    for (const text of ['{ broken', 'null', '[]', '"text"']) {
      writeFileSync(file, text);
      assert.equal(store.get('a'), undefined);
    }
    writeFileSync(file, JSON.stringify({ a: { version: '9.9', plain: false }, b: null, c: { version: '3.4' }, d: { version: '3.4', plain: false } }));
    assert.deepEqual(['a', 'b', 'c'].map(id => store.get(id)), [undefined, undefined, undefined]);
    assert.deepEqual(store.get('d'), { version: '3.4', plain: false });
    assert.equal(errors.length, 0);
    new ProtocolStore(join(folder, 'missing', 'protocols.json'), message => { errors.push(message); }).set('a', { version: '3.4', plain: false });
    assert.equal(errors.length, 1);
  });
});
