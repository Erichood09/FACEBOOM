import test from 'node:test';
import assert from 'node:assert/strict';
import { getLiveCameraFacing } from '../src/liveCameraFacing.js';

test('detects the front-facing camera from media track settings', () => {
  assert.equal(getLiveCameraFacing({ facingMode: 'user' }), 'user');
});

test('detects the rear-facing camera from media track settings', () => {
  assert.equal(getLiveCameraFacing({ facingMode: 'environment' }), 'environment');
});

test('uses the fallback for missing or unsupported facing modes', () => {
  assert.equal(getLiveCameraFacing({ facingMode: 'left' }), 'user');
  assert.equal(getLiveCameraFacing(null), 'user');
  assert.equal(getLiveCameraFacing(null, 'environment'), 'environment');
});
