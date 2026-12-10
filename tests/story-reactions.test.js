import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeStoryReactions } from '../src/storyReactions.js';

test('story reaction counts exclude members blocked in either direction', () => {
  const reactions = [
    { id: 'alice', userId: 'alice', emoji: '❤️' },
    { id: 'bob', userId: 'bob', emoji: '❤️' },
    { id: 'carol', userId: 'carol', emoji: '😂' }
  ];
  const result = summarizeStoryReactions(reactions, ['bob'], ['❤️', '😂', '😮']);
  assert.deepEqual(result.visibleReactions, [reactions[0], reactions[2]]);
  assert.deepEqual(result.counts, { '❤️': 1, '😂': 1, '😮': 0 });
});

test('story reaction summary fails safely for missing reaction data', () => {
  assert.deepEqual(
    summarizeStoryReactions(null, ['bob'], ['❤️']),
    { visibleReactions: [], counts: { '❤️': 0 } }
  );
});
