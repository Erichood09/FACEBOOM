import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeStoryReactions } from '../src/storyReactions.js';

test('subtracts blocked members from aggregate Story reaction counts', () => {
  const counts = summarizeStoryReactions(
    [{ emoji: '❤️', count: 3 }, { emoji: '😂', count: 2 }, { emoji: '😮', count: 0 }],
    [{ userId: 'blocked-a', emoji: '❤️' }, { userId: 'blocked-b', emoji: '😂' }],
    ['❤️', '😂', '😮']
  );
  assert.deepEqual(counts, { '❤️': 2, '😂': 1, '😮': 0 });
});

test('clamps missing or inconsistent aggregate counts at zero', () => {
  assert.deepEqual(
    summarizeStoryReactions([], [{ emoji: '❤️' }], ['❤️']),
    { '❤️': 0 }
  );
});
