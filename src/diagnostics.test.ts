import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDeviceDiagnosticReport } from './diagnostics.js';
import { classify } from './engine/classify.js';
import type { TuyaDevice } from './tuya/types.js';

const device: TuyaDevice = {
  id: 'secret-device-id',
  name: 'Private living room device',
  category: 'cz',
  online: true,
  productId: 'private-product-id',
  productName: 'Smart Switch',
  ownerId: 'private-owner-id',
  schema: [{
    code: 'switch_1',
    mode: 'rw',
    type: 'Boolean',
    property: { type: 'bool', min: 0, max: 1, unit: 'state', localKey: 'must-not-leak' },
  }],
  status: [
    { code: 'switch_1', value: true },
    { code: 'unlock_password', value: '123456' },
  ],
};

test('diagnostic report includes useful schema metadata but no identifying or live data', () => {
  const report = buildDeviceDiagnosticReport({
    device,
    generatedAt: new Date('2026-12-23T12:00:00.000Z'),
  });
  const serialized = JSON.stringify(report);

  assert.equal(report.formatVersion, 1);
  assert.equal(report.generatedAt, '2026-12-23T12:00:00.000Z');
  assert.equal(report.device.schema[0]?.property['max'], 1);
  assert.equal(report.device.status[0]?.valueType, 'boolean');
  assert.equal(report.device.status.length, 1);
  assert.equal(report.device.schema.some(entry => entry.code === 'unlock_password'), false);
  for (const secret of [
    device.id, device.name, device.productId, device.ownerId,
    'must-not-leak', '123456', 'secret-device-id',
  ]) {
    assert.equal(serialized.includes(secret), false);
  }
  assert.equal(serialized.includes('"value":'), false);
  assert.equal(serialized.includes('unlock_password'), false);
});

test('diagnostic report keeps only allowlisted Thing Model metadata', () => {
  const report = buildDeviceDiagnosticReport({
    device,
    thingModel: {
      services: [{
        properties: [{
          code: 'countdown',
          accessMode: 'rw',
          abilityId: 7,
          typeSpec: { type: 'value', min: 0, max: 3600, unit: 's', password: 'private' },
        }],
      }],
      deviceId: 'private-device-id',
    },
  });
  const serialized = JSON.stringify(report);
  assert.match(serialized, /countdown/);
  assert.match(serialized, /3600/);
  assert.equal(serialized.includes('private'), false);
});

test('malformed Thing Model data is omitted safely', () => {
  const report = buildDeviceDiagnosticReport({ device, thingModel: { services: 'invalid' } });
  assert.equal(report.device.thingModel, undefined);
});

test('diagnostic report says what the plugin detected', () => {
  const report = buildDeviceDiagnosticReport({ device });
  assert.equal(report.detected.kind, classify(device).kind);
  assert.ok(report.detected.capabilities.includes('switch(switch_1)'));
  assert.equal(report.detected.experimental, undefined);
});

test('the detected part lists unused data points but never a sensitive code', () => {
  const entry = (code: string): TuyaDevice['schema'][number] => ({ code, mode: 'rw', type: 'String', property: {} });
  const report = buildDeviceDiagnosticReport({
    device: { ...device, schema: [...device.schema, entry('mystery_mode'), entry('unlock_password'), entry('local_key_hint')] },
  });
  assert.ok(report.detected.unusedCodes.includes('mystery_mode'));
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes('unlock_password'), false);
  assert.equal(serialized.includes('local_key_hint'), false);
});

test('the report says when Tuya did not give the schema, without the text of the answer', () => {
  const report = buildDeviceDiagnosticReport({ device: { ...device, schema: [], schemaMissing: 'code 2009: no schema for secret-device-id' } });
  assert.equal(report.device.schemaError, 'code 2009');
  assert.equal(JSON.stringify(report).includes('secret-device-id'), false);
  assert.equal(buildDeviceDiagnosticReport({ device }).device.schemaError, undefined);
});
