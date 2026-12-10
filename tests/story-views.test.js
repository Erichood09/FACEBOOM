import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeStoryViews } from '../src/storyViews.js';

test('hides viewers blocked in either direction from the visible list and count', () => {
  const viewers = [
    { id: 'alice', userId: 'alice' },
    { id: 'bob', userId: 'bob' },
    { id: 'carol', userId: 'carol' }
  ];
  const result = summarizeStoryViews(3, ['bob'], ['bob', 'david'], viewers);
  assert.equal(result.count, 2);
  assert.deepEqual(result.visibleViews, [viewers[0], viewers[2]]);
});

test('does not allow hidden viewer count subtraction below zero', () => {
  assert.equal(summarizeStoryViews(0, ['bob'], ['bob']).count, 0);
});
