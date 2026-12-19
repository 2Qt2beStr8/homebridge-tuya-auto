import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TuyaApi, buildQuery, buildStringToSign, computeSign, isMd5Hex, md5Hex, sha256Hex } from './api.js';

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const noop = (): void => undefined;
const log = { info: noop, warn: noop, error: noop, debug: noop };

test('sha256 of an empty body', () => {
  assert.equal(sha256Hex(''), EMPTY_SHA256);
});

test('string to sign for a token request', () => {
  const expected = `GET\n${EMPTY_SHA256}\nclient_id:abc123\n\n/v1.0/token?grant_type=1`;
  assert.equal(buildStringToSign('GET', '/v1.0/token?grant_type=1', '', 'abc123'), expected);
});

test('signature of a token request has no access token part', () => {
  const stringToSign = buildStringToSign('GET', '/v1.0/token?grant_type=1', '', 'abc123');
  const sign = computeSign({ clientId: 'abc123', secret: 'secret', accessToken: '', t: 1700000000000, nonce: 'nonce-1', stringToSign });
  assert.equal(sign, 'DBF249978D535D1825E8788FBA6A53331A208DC4E5F5A70517FE853B493806C0');
});

test('signature of a business request with body and token', () => {
  const body = '{"a":1}';
  assert.equal(sha256Hex(body), '015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862');
  const stringToSign = buildStringToSign('POST', '/v1.0/devices/d1/commands', body, 'abc123');
  const sign = computeSign({ clientId: 'abc123', secret: 'secret', accessToken: 'tok-xyz', t: 1700000000000, nonce: 'nonce-1', stringToSign });
  assert.equal(sign, '631C6C489E9AC101A93E12BD4A0A2DF25C01F9963C549F8E6BA0323FB831FF70');
});

test('query is sorted and skips undefined values', () => {
  assert.equal(buildQuery({ b: 2, a: 'x y', c: undefined }, false), 'a=x y&b=2');
  assert.equal(buildQuery({ b: 2, a: 'x y' }, true), 'a=x%20y&b=2');
  assert.equal(buildQuery(undefined, false), '');
});

test('password hashing helpers', () => {
  assert.equal(md5Hex('pw'), '8fe4c11451281c094a6578e6ddbf5eed');
  assert.equal(isMd5Hex('8fe4c11451281c094a6578e6ddbf5eed'), true);
  assert.equal(isMd5Hex('not-a-hash'), false);
});

test('only https Tuya data centers are accepted', () => {
  const options = { accessId: 'id', accessKey: 'key' };
  assert.doesNotThrow(() => new TuyaApi({ ...options, endpoint: 'https://openapi.tuyaeu.com' }, log));
  assert.throws(() => new TuyaApi({ ...options, endpoint: 'http://openapi.tuyaeu.com' }, log));
  assert.throws(() => new TuyaApi({ ...options, endpoint: 'https://evil.example.com' }, log));
  assert.throws(() => new TuyaApi({ ...options, endpoint: 'https://openapi.tuyaeu.com.evil.example' }, log));
});
