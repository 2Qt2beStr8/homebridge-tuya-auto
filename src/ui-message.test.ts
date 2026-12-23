import assert from 'node:assert/strict';
import test from 'node:test';
import { LOGIN_HINTS } from './tuya/api.js';
import { cloudFailureMessage, connectedMessage } from './ui-message.js';

void test('a login failure carries the hint of the log', () => {
  const text = cloudFailureMessage('login', 1106);
  assert.ok(text.startsWith('Tuya Cloud login failed (code 1106). '));
  assert.ok(text.includes(LOGIN_HINTS[1106] ?? 'missing'));
});

void test('an error after the login carries its hint too', () => {
  const text = cloudFailureMessage('devices', 28841002);
  assert.ok(text.startsWith('Tuya Cloud did not give the device list (code 28841002). '));
  assert.ok(text.includes('subscription'));
  assert.ok(cloudFailureMessage('devices', 28841105).includes('authorize'));
});

void test('a code without a hint still says what to check', () => {
  assert.equal(cloudFailureMessage('login', 9999), 'Tuya Cloud login failed (code 9999). Check the account and project settings.');
});

void test('no answer from Tuya points to the connection', () => {
  assert.ok(cloudFailureMessage('login', -1).includes('internet connection'));
});

void test('the connected text counts the devices and explains an empty list', () => {
  assert.ok(connectedMessage(14).includes('14 device(s) found'));
  assert.ok(connectedMessage(0).includes('lists no devices'));
  assert.ok(connectedMessage(0).includes('Link App Account'));
});
