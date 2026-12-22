import assert from 'node:assert/strict';
import test from 'node:test';
import { ReportLog } from './local-report.js';

void test('nothing reported means nothing is confirmed', () => {
  const log = new ReportLog();
  assert.equal(log.reportedSince('pump', 'switch_1', 0), false);
});

void test('a report counts only after the given time', () => {
  const log = new ReportLog();
  log.record('pump', ['switch_1'], 1000);
  assert.equal(log.reportedSince('pump', 'switch_1', 999), true);
  assert.equal(log.reportedSince('pump', 'switch_1', 1000), false);
  assert.equal(log.reportedSince('pump', 'switch_1', 1001), false);
});

void test('a report of other data points does not count', () => {
  const log = new ReportLog();
  log.record('pump', ['cur_power', 'cur_voltage'], 5000);
  assert.equal(log.reportedSince('pump', 'switch_1', 1000), false);
  assert.equal(log.reportedSince('pump', 'cur_power', 1000), true);
});

void test('a new report with the same value updates the time', () => {
  const log = new ReportLog();
  log.record('pump', ['switch_1'], 1000);
  assert.equal(log.reportedSince('pump', 'switch_1', 1500), false);
  log.record('pump', ['switch_1'], 2000);
  assert.equal(log.reportedSince('pump', 'switch_1', 1500), true);
});

void test('several data points in one report are all noted', () => {
  const log = new ReportLog();
  log.record('pump', ['switch_1', 'switch_2'], 3000);
  assert.equal(log.reportedSince('pump', 'switch_1', 2000), true);
  assert.equal(log.reportedSince('pump', 'switch_2', 2000), true);
});

void test('two devices do not influence each other', () => {
  const log = new ReportLog();
  log.record('pump', ['switch_1'], 4000);
  assert.equal(log.reportedSince('valve', 'switch_1', 1000), false);
});


void test('forget removes all report history for a removed device', () => {
  const log = new ReportLog();
  log.record('removed', ['switch_1', 'cur_power'], 4000);
  log.record('current', ['switch_1'], 4000);
  log.forget('removed');
  assert.equal(log.reportedSince('removed', 'switch_1', 1000), false);
  assert.equal(log.reportedSince('removed', 'cur_power', 1000), false);
  assert.equal(log.reportedSince('current', 'switch_1', 1000), true);
});
