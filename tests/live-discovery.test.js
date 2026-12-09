import test from 'node:test';
import assert from 'node:assert/strict';
import { filterLiveStreams } from '../src/liveDiscovery.js';

const now = 200000;
const stream = (id, overrides = {}) => ({
  id,
  status: 'live',
  hostUid: `host-${id}`,
  hostName: `Creator ${id}`,
  title: `Broadcast ${id}`,
  category: 'Talk',
  lastHeartbeat: { toMillis: () => now - 1000 },
  ...overrides
});

test('filters live discovery by creator, title and category without case sensitivity', () => {
  const streams = [
    stream('one', { hostName: 'Music Maker', category: 'Music' }),
    stream('two', { title: 'Gaming with friends', category: 'Gaming' }),
    stream('three')
  ];
  assert.deepEqual(filterLiveStreams(streams, { search: 'MUSIC', now }).map((item) => item.id), ['one']);
  assert.deepEqual(filterLiveStreams(streams, { search: 'GAMING', now }).map((item) => item.id), ['two']);
  assert.deepEqual(filterLiveStreams(streams, { category: 'Gaming', now }).map((item) => item.id), ['two']);
});

test('excludes ended, stale, future-dated and own broadcasts', () => {
  const streams = [
    stream('active'),
    stream('ended', { status: 'ended' }),
    stream('stale', { lastHeartbeat: { toMillis: () => now - 90000 } }),
    stream('future', { lastHeartbeat: { toMillis: () => now + 60000 } }),
    stream('own', { hostUid: 'me' })
  ];
  assert.deepEqual(filterLiveStreams(streams, { now, excludeHostUid: 'me' }).map((item) => item.id), ['active']);
});

test('sorts active broadcasts by most recent heartbeat and safely handles invalid input', () => {
  const streams = [
    stream('older', { lastHeartbeat: { toMillis: () => now - 5000 } }),
    stream('newer', { lastHeartbeat: { toMillis: () => now - 500 } })
  ];
  assert.deepEqual(filterLiveStreams(streams, { now }).map((item) => item.id), ['newer', 'older']);
  assert.deepEqual(filterLiveStreams(null, { now }), []);
});
