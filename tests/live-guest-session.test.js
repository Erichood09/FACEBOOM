import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldConnectAsGuest } from '../src/liveGuestSession.js';

test('promotes an approved viewer into a guest session', () => {
  assert.equal(shouldConnectAsGuest({ requestStatus: 'approved', roomMode: 'viewer' }), true);
});

test('connects an approved member who has not joined the room yet', () => {
  assert.equal(shouldConnectAsGuest({ requestStatus: 'approved', roomMode: '' }), true);
});

test('does not reconnect a member who is already a guest', () => {
  assert.equal(shouldConnectAsGuest({ requestStatus: 'approved', roomMode: 'guest' }), false);
});

test('does not connect before approval or while a connection is already starting', () => {
  assert.equal(shouldConnectAsGuest({ requestStatus: 'pending', roomMode: 'viewer' }), false);
  assert.equal(shouldConnectAsGuest({ requestStatus: 'approved', roomMode: 'viewer', connecting: true }), false);
});
