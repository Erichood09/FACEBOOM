import test from 'node:test';
import assert from 'node:assert/strict';
import { formatLiveDuration } from '../src/liveDuration.js';

test('formats a live broadcast duration under one hour', () => {
  assert.equal(formatLiveDuration(1000, 65000), '01:04');
});

test('formats a live broadcast duration with hours', () => {
  assert.equal(formatLiveDuration(1000, 3662000), '01:01:01');
});

test('supports Firestore Timestamp-like values', () => {
  assert.equal(formatLiveDuration({ toMillis: () => 1000 }, 121000), '02:00');
});

test('shows Starting for unresolved or invalid timestamps', () => {
  assert.equal(formatLiveDuration(null, 5000), 'Starting');
  assert.equal(formatLiveDuration({ toMillis: () => NaN }, 5000), 'Starting');
  assert.equal(formatLiveDuration(6000, 5000), 'Starting');
});
