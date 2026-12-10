import test from 'node:test';
import assert from 'node:assert/strict';
import { stopMediaStreamTracks } from '../src/liveMediaCleanup.js';

test('stops every track in a preview stream', () => {
  const stopped = [];
  const stream = {
    getTracks: () => [
      { stop: () => stopped.push('video') },
      { stop: () => stopped.push('audio') }
    ]
  };
  stopMediaStreamTracks(stream);
  assert.deepEqual(stopped, ['video', 'audio']);
});

test('safely handles an absent stream', () => {
  assert.doesNotThrow(() => stopMediaStreamTracks(null));
});
