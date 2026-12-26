import assert from 'node:assert/strict';
import test from 'node:test';
import { CREDENTIALS_DELAY_MS, RetryPlan, errorKind, formatWait, loginFailureKind, nextDelay } from './retry.js';
import { cloudHint } from './tuya/api.js';
import { TuyaCloudError } from './tuya/devices.js';

void test('nextDelay for a network problem grows and stops at ten minutes', () => {
  const delays = [1, 2, 3, 4, 5, 6, 50].map(attempt => nextDelay('temporary', attempt));
  assert.deepEqual(delays, [30_000, 60_000, 120_000, 300_000, 600_000, 600_000, 600_000]);
});

void test('nextDelay treats an attempt below 1 or not a number like the first attempt', () => {
  assert.equal(nextDelay('temporary', 0), 30_000);
  assert.equal(nextDelay('temporary', -3), 30_000);
  assert.equal(nextDelay('temporary', Number.NaN), 30_000);
  assert.equal(nextDelay('temporary', 2.9), 60_000);
});

void test('nextDelay after a refused login is always fifteen minutes', () => {
  assert.equal(CREDENTIALS_DELAY_MS, 900_000);
  for (const attempt of [1, 2, 10, 1000]) {
    assert.equal(nextDelay('credentials', attempt), 900_000);
  }
});

void test('formatWait names seconds below two minutes and minutes above', () => {
  assert.equal(formatWait(30_000), '30 seconds');
  assert.equal(formatWait(60_000), '60 seconds');
  assert.equal(formatWait(119_000), '119 seconds');
  assert.equal(formatWait(120_000), '2 minutes');
  assert.equal(formatWait(300_000), '5 minutes');
  assert.equal(formatWait(600_000), '10 minutes');
  assert.equal(formatWait(900_000), '15 minutes');
});

void test('formatWait never says zero seconds', () => {
  assert.equal(formatWait(0), '1 seconds');
  assert.equal(formatWait(400), '1 seconds');
});

void test('loginFailureKind separates a wrong account from a network problem', () => {
  for (const code of [1004, 1106, 1114, 2401, 2406]) {
    assert.equal(loginFailureKind(code), 'credentials');
  }
  for (const code of [-1, 400, 429, 500, 502, 599]) {
    assert.equal(loginFailureKind(code), 'temporary');
  }
  assert.equal(loginFailureKind(28_841_002), 'credentials');
  assert.equal(loginFailureKind(600), 'credentials');
});

void test('errorKind reads the code of a Tuya Cloud error', () => {
  assert.equal(errorKind(new Error('socket hang up')), 'temporary');
  assert.equal(errorKind('text'), 'temporary');
  assert.equal(errorKind(new TuyaCloudError('no network', -1)), 'temporary');
  assert.equal(errorKind(new TuyaCloudError('wrong account', 1106)), 'credentials');
});

void test('RetryPlan allows one start at a time', () => {
  const plan = new RetryPlan();
  assert.equal(plan.begin(), true);
  assert.equal(plan.begin(), false);
  assert.equal(plan.failed('temporary'), 30_000);
  assert.equal(plan.begin(), true);
  assert.equal(plan.begin(), false);
});

void test('RetryPlan waits longer after every network failure', () => {
  const plan = new RetryPlan();
  const waits: number[] = [];
  for (let index = 0; index < 6; index++) {
    assert.equal(plan.begin(), true);
    waits.push(plan.failed('temporary'));
  }
  assert.deepEqual(waits, [30_000, 60_000, 120_000, 300_000, 600_000, 600_000]);
});

void test('RetryPlan keeps the fifteen minutes after a refused login and allows a later login', () => {
  const plan = new RetryPlan();
  for (let index = 0; index < 3; index++) {
    assert.equal(plan.begin(), true);
    assert.equal(plan.failed('credentials'), 900_000);
  }
  assert.equal(plan.begin(), true);
});

void test('RetryPlan never starts again after a start has worked', () => {
  const plan = new RetryPlan();
  assert.equal(plan.begin(), true);
  plan.failed('temporary');
  assert.equal(plan.begin(), true);
  plan.succeeded();
  assert.equal(plan.begin(), false);
  assert.equal(plan.begin(), false);
});

void test('RetryPlan starts counting again from the first wait after a success of an earlier start', () => {
  const plan = new RetryPlan();
  assert.equal(plan.begin(), true);
  assert.equal(plan.failed('temporary'), 30_000);
  assert.equal(plan.begin(), true);
  assert.equal(plan.failed('temporary'), 60_000);
});


void test('cloudHint explains the usual Tuya errors after the login and knows no hint for others', () => {
  assert.match(cloudHint(28841002) ?? '', /expired/);
  assert.match(cloudHint(28841105) ?? '', /authorize/);
  assert.match(cloudHint(1106) ?? '', /link it again/);
  assert.equal(cloudHint(99999), undefined);
});

void test('a wrong clock is tried again soon and explained', () => {
  assert.equal(loginFailureKind(1013), 'temporary');
  assert.match(cloudHint(1013) ?? '', /clock/);
});
