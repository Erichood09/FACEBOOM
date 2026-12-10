import test from 'node:test';
import assert from 'node:assert/strict';
import { canAttemptInitialLiveJoin } from '../src/liveDeepLink.js';

const ready = { initialStreamId: 'live-123', attempted: false, failed: false, streamsLoaded: true, busy: false, activeStream: null };

test('attempts a shared live link when the stream list is ready', () => {
  assert.equal(canAttemptInitialLiveJoin(ready), true);
});

test('does not repeat automatic attempts after failure or a previous attempt', () => {
  assert.equal(canAttemptInitialLiveJoin({ ...ready, failed: true }), false);
  assert.equal(canAttemptInitialLiveJoin({ ...ready, attempted: true }), false);
});

test('waits until loading and busy states finish and avoids replacing an active stream', () => {
  assert.equal(canAttemptInitialLiveJoin({ ...ready, streamsLoaded: false }), false);
  assert.equal(canAttemptInitialLiveJoin({ ...ready, busy: true }), false);
  assert.equal(canAttemptInitialLiveJoin({ ...ready, activeStream: { id: 'another-live' } }), false);
});

test('does not attempt when no shared stream id is present', () => {
  assert.equal(canAttemptInitialLiveJoin({ ...ready, initialStreamId: '' }), false);
});
