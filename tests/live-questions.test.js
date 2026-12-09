import test from 'node:test';
import assert from 'node:assert/strict';
import { filterLiveQuestions } from '../src/liveQuestions.js';

const questions = [
  { id: 'answered', status: 'answered', pinned: false },
  { id: 'open', status: 'open', pinned: false },
  { id: 'pinned', status: 'open', pinned: true },
  { id: 'dismissed', status: 'dismissed', pinned: false }
];

test('host open-only view excludes answered and dismissed questions', () => {
  assert.deepEqual(filterLiveQuestions(questions, { includeClosed: false }).map((q) => q.id), ['pinned', 'open']);
});

test('all-questions view preserves closed questions and prioritises pinned questions', () => {
  assert.deepEqual(filterLiveQuestions(questions).map((q) => q.id), ['pinned', 'answered', 'open', 'dismissed']);
});

test('handles missing or invalid question collections safely', () => {
  assert.deepEqual(filterLiveQuestions(null), []);
  assert.deepEqual(filterLiveQuestions(undefined, { includeClosed: false }), []);
});
