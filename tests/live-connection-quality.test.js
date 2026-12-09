import test from 'node:test';
import assert from 'node:assert/strict';
import { getLiveConnectionQualityLabel } from '../src/liveConnectionQuality.js';

test('describes each reported LiveKit connection quality', () => {
  assert.equal(getLiveConnectionQualityLabel('excellent'), 'Excellent connection');
  assert.equal(getLiveConnectionQualityLabel('good'), 'Good connection');
  assert.equal(getLiveConnectionQualityLabel('poor'), 'Weak connection');
  assert.equal(getLiveConnectionQualityLabel('lost'), 'Connection lost');
});

test('uses a neutral label for unknown or unresolved quality', () => {
  assert.equal(getLiveConnectionQualityLabel('unknown'), 'Checking connection');
  assert.equal(getLiveConnectionQualityLabel(undefined), 'Checking connection');
});
