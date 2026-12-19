import assert from 'node:assert/strict';
import { test } from 'node:test';
import { safePath } from './api.js';

test('masks user, home and device IDs in logged paths', () => {
  assert.equal(safePath('/v1.0/users/abc123/homes'), '/v1.0/users/***/homes');
  assert.equal(safePath('/v1.0/homes/42/devices'), '/v1.0/homes/***/devices');
  assert.equal(safePath('/v1.0/devices/bf1234/specifications'), '/v1.0/devices/***/specifications');
});

test('masks the refresh token path', () => {
  assert.equal(safePath('/v1.0/token/secret'), '/v1.0/token/***');
});
