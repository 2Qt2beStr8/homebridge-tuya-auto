import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { SwitchOffOrder } from './switch-off.js';
import type { Delivery } from './valve-shutdown.js';

interface Device { on: boolean; sent: string[]; obeys: boolean; way: Delivery | 'fails' }

function setup(t: TestContext, device: Device): { order: SwitchOffOrder; outcomes: [boolean, number][]; pass: (seconds: number) => Promise<void> } {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const outcomes: [boolean, number][] = [];
  const order = new SwitchOffOrder({
    codes: () => (device.on ? ['switch_1'] : []),
    send: code => {
      device.sent.push(code);
      if (device.way === 'fails') return Promise.reject(new Error('no network'));
      if (device.obeys) device.on = false;
      return Promise.resolve(device.way);
    },
    wait: ms => new Promise(done => { setTimeout(done, ms); }),
    read: () => Promise.resolve([{ code: 'switch_1', value: device.on }]),
    onOutcome: (off, attempt) => { outcomes.push([off, attempt]); },
  });
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  };
  return {
    order,
    outcomes,
    pass: async seconds => {
      await settle();
      for (let i = 0; i < seconds; i += 1) {
        t.mock.timers.tick(1000);
        await settle();
      }
    },
  };
}

test('a locally confirmed command ends the order at once', async t => {
  const device: Device = { on: true, sent: [], obeys: true, way: 'local' };
  const { order, outcomes, pass } = setup(t, device);
  order.start();
  order.start();
  await pass(600);
  assert.deepEqual([device.sent.length, outcomes, order.open], [1, [[true, 1]], false]);
});

test('that the cloud accepted the command is not enough: the state is read, and the command repeated', async t => {
  const device: Device = { on: true, sent: [], obeys: false, way: 'cloud' };
  const { order, outcomes, pass } = setup(t, device);
  order.start();
  await pass(8);
  assert.deepEqual(outcomes, [[false, 1]]);
  device.obeys = true;
  await pass(30 + 8);
  assert.deepEqual(outcomes, [[false, 1], [true, 2]]);
  await pass(600);
  assert.equal(device.sent.length, 2);
});

test('a report "off" from anywhere ends the order', async t => {
  const device: Device = { on: true, sent: [], obeys: false, way: 'cloud' };
  const { order, outcomes, pass } = setup(t, device);
  order.start();
  await pass(3);
  order.update(false);
  await pass(3600);
  assert.deepEqual([device.sent.length, outcomes], [1, [[true, 1]]]);
});

test('nothing is sent to an outlet that is offline, and it goes on as soon as the outlet is back', async t => {
  const device: Device = { on: true, sent: [], obeys: true, way: 'local' };
  const { order, outcomes, pass } = setup(t, device);
  order.update(undefined);
  order.start();
  await pass(7200);
  assert.equal(device.sent.length, 0);
  order.update(true);
  await pass(1);
  assert.deepEqual([device.sent.length, outcomes], [1, [[true, 1]]]);
});

test('attempts become rare, and a cancelled order sends nothing more', async t => {
  const device: Device = { on: true, sent: [], obeys: false, way: 'fails' };
  const { order, pass } = setup(t, device);
  order.start();
  await pass(9 * 30 + 1);
  assert.equal(device.sent.length, 10);
  await pass(20 * 300);
  assert.equal(device.sent.length, 30);
  await pass(3600);
  assert.equal(device.sent.length, 31);
  order.cancel();
  await pass(7200);
  assert.equal(device.sent.length, 31);
});

test('a new order after a cancelled one works, also while the old attempt still waits', async t => {
  const device: Device = { on: true, sent: [], obeys: false, way: 'cloud' };
  const { order, outcomes, pass } = setup(t, device);
  order.start();
  await pass(2);
  order.cancel();
  order.start();
  device.obeys = true;
  await pass(20);
  assert.deepEqual([outcomes, order.open, device.on], [[[true, 1]], false, false]);
});
