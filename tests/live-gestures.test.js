import test from 'node:test';
import assert from 'node:assert/strict';
import { isTouchDoubleTap } from '../src/liveGestures.js';

test('recognizes two touch taps within the gesture window', () => {
  assert.equal(isTouchDoubleTap('touch', 1000, 1250), true);
});

test('rejects touch taps outside the gesture window', () => {
  assert.equal(isTouchDoubleTap('touch', 1000, 1321), false);
});

test('rejects mouse and pen pointer events', () => {
  assert.equal(isTouchDoubleTap('mouse', 1000, 1100), false);
  assert.equal(isTouchDoubleTap('pen', 1000, 1100), false);
});

test('rejects missing, invalid, or backwards timestamps', () => {
  assert.equal(isTouchDoubleTap('touch', 0, 100), false);
  assert.equal(isTouchDoubleTap('touch', NaN, 100), false);
  assert.equal(isTouchDoubleTap('touch', 1000, 900), false);
});

test('supports a configured gesture window', () => {
  assert.equal(isTouchDoubleTap('touch', 1000, 1400, 450), true);
});
