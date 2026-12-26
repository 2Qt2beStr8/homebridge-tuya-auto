import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ExtraAccessory } from './extra-accessory.js';

test('a garage door is never switched locally, other experimental devices are', async () => {
  const tried: string[] = [];
  const send = (kind: string): Promise<boolean> => {
    const accessory = Object.create(ExtraAccessory.prototype) as ExtraAccessory;
    Object.assign(accessory, { plan: { kind }, localCommand: () => { tried.push(kind); return Promise.resolve(true); } });
    return (accessory as unknown as { sendLocally: (code: string, value: boolean) => Promise<boolean> }).sendLocally('switch_1', true);
  };
  assert.equal(await send('garage'), false);
  assert.equal(await send('fan'), true);
  assert.deepEqual(tried, ['fan']);
});
