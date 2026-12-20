import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseRename } from './mqtt.js';

test('reads the new name from a name update message', () => {
  assert.deepEqual(parseRename('dev1', { bizCode: 'nameUpdate', bizData: { name: ' Desk lamp ' } }), {
    deviceId: 'dev1',
    renamed: true,
    name: 'Desk lamp',
  });
});

test('accepts the long message name and a message without a name', () => {
  assert.deepEqual(parseRename('dev1', { bizCode: 'deviceNameUpdate' }), { deviceId: 'dev1', renamed: true });
});

test('ignores other message types', () => {
  assert.equal(parseRename('dev1', { bizCode: 'online' }), undefined);
  assert.equal(parseRename('dev1', {}), undefined);
});
