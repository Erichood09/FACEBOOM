import test from 'node:test';
import assert from 'node:assert/strict';
import { filterBlockedActors } from '../src/blockPrivacy.js';

test('filters blocked actors in either block direction from secondary lists', () => {
  const items = [
    { id: 'friend-a', actorUid: 'friend-a' },
    { id: 'friend-b', actorUid: 'friend-b' },
    { id: 'friend-c', actorUid: 'friend-c' }
  ];
  assert.deepEqual(
    filterBlockedActors(items, new Set(['friend-b'])),
    [items[0], items[2]]
  );
});

test('filters notification actors and preserves items without an actor UID', () => {
  const items = [
    { id: 'n1', actorUid: 'blocked-user' },
    { id: 'n2', actorUid: 'allowed-user' },
    { id: 'n3' }
  ];
  assert.deepEqual(
    filterBlockedActors(items, new Set(['blocked-user'])),
    [items[1], items[2]]
  );
});

test('fails closed until both block directions are available', () => {
  assert.deepEqual(filterBlockedActors([{ id: 'a' }], null), []);
});

test('filters blocked post reaction authors before calculating visible counts', () => {
  const postLikes = [
    { id: 'member-a', userId: 'member-a', reaction: '❤️' },
    { id: 'member-b', userId: 'member-b', reaction: '👍' },
    { id: 'member-c', userId: 'member-c', reaction: '❤️' }
  ];
  const visibleLikes = filterBlockedActors(postLikes, new Set(['member-b']));
  assert.deepEqual(visibleLikes, [postLikes[0], postLikes[2]]);
  assert.equal(visibleLikes.length, 2);
});
