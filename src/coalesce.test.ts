import assert from 'node:assert/strict';
import test from 'node:test';
import { coalesce } from './coalesce.js';

function pause(): Promise<void> {
  return new Promise<void>(resolve => {
    setTimeout(resolve, 10);
  });
}

void test('overlapping calls with the same key run the task once', async () => {
  const running = new Map<string, Promise<string>>();
  let runs = 0;
  const task = async (): Promise<string> => {
    runs += 1;
    await pause();
    return 'done';
  };
  const results = await Promise.all([coalesce(running, 'on', task), coalesce(running, 'on', task), coalesce(running, 'on', task)]);
  assert.deepEqual(results, ['done', 'done', 'done']);
  assert.equal(runs, 1);
  assert.equal(running.size, 0);
});

void test('calls with different keys run separately', async () => {
  const running = new Map<string, Promise<string>>();
  let runs = 0;
  const task = async (): Promise<string> => {
    runs += 1;
    await pause();
    return 'done';
  };
  await Promise.all([coalesce(running, 'on', task), coalesce(running, 'off', task)]);
  assert.equal(runs, 2);
});

void test('a call after the first one has finished runs again', async () => {
  const running = new Map<string, Promise<string>>();
  let runs = 0;
  const task = async (): Promise<string> => {
    runs += 1;
    await pause();
    return 'done';
  };
  await coalesce(running, 'on', task);
  await coalesce(running, 'on', task);
  assert.equal(runs, 2);
});

void test('a failure reaches every caller and the next call runs again', async () => {
  const running = new Map<string, Promise<string>>();
  let runs = 0;
  const failing = async (): Promise<string> => {
    runs += 1;
    await pause();
    throw new Error('failed');
  };
  const results = await Promise.allSettled([coalesce(running, 'on', failing), coalesce(running, 'on', failing)]);
  assert.deepEqual(
    results.map(result => result.status),
    ['rejected', 'rejected'],
  );
  assert.equal(runs, 1);
  assert.equal(running.size, 0);
  const again = await coalesce(running, 'on', async () => {
    runs += 1;
    await pause();
    return 'ok';
  });
  assert.equal(again, 'ok');
  assert.equal(runs, 2);
});
