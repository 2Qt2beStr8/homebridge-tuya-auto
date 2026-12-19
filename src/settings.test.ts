import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js';

test('platform and plugin names match config.schema.json and package.json', () => {
  assert.equal(PLATFORM_NAME, 'TuyaAuto');
  assert.equal(PLUGIN_NAME, '@2qt2bestr8/homebridge-tuya-auto');
});
