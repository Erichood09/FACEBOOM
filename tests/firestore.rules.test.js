import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeProfileMedia } from '../src/profileMedia.js';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  deleteField,
  documentId,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  startAfter,
  query,
  setDoc,
  updateDoc,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';

let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-faceboom',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  for (const uid of ['alice', 'bob', 'mallory', 'mod']) {
    await seed(`users/${uid}`, { accountStatus: 'active' });
  }
});

after(async () => {
  await testEnv.cleanup();
});

async function seed(path, data) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), path), data);
  });
}

test('online presence is readable only by accepted unblocked friends and writable only by its owner', async () => {
  await seed('users/alice/friends/bob', { uid: 'bob', fullName: 'Bob' });
  await seed('users/bob/friends/alice', { uid: 'alice', fullName: 'Alice' });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const malloryDb = testEnv.authenticatedContext('mallory').firestore();
  const alicePresence = doc(aliceDb, 'users/alice/presence/current');

  await assertSucceeds(setDoc(alicePresence, {
    isOnline: true,
    lastActiveAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));
  await assertSucceeds(getDoc(doc(bobDb, 'users/alice/presence/current')));
  await assertFails(getDoc(doc(malloryDb, 'users/alice/presence/current')));
  await assertFails(setDoc(doc(bobDb, 'users/alice/presence/current'), {
    isOnline: false,
    lastActiveAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));

  await seed('users/alice/blocked/bob', { uid: 'bob', createdAt: new Date() });
  await assertFails(getDoc(doc(bobDb, 'users/alice/presence/current')));
});

test('a member can read their friends in bounded cursor pages but other members cannot', async () => {
  const firstTime = new Date('2026-02-03T00:00:00.000Z');
  const secondTime = new Date('2026-02-02T00:00:00.000Z');
  await seed('users/alice/friends/bob', {
    uid: 'bob', fullName: 'Bob', friendSince: firstTime,
  });
  await seed('users/alice/friends/carol', {
    uid: 'carol', fullName: 'Carol', friendSince: secondTime,
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const malloryDb = testEnv.authenticatedContext('mallory').firestore();
  const firstPage = await assertSucceeds(getDocs(query(
    collection(aliceDb, 'users', 'alice', 'friends'),
    orderBy('friendSince', 'desc'),
    orderBy(documentId(), 'asc'),
    limit(1)
  )));
  assert.deepEqual(firstPage.docs.map((item) => item.id), ['bob']);

  const secondPage = await assertSucceeds(getDocs(query(
    collection(aliceDb, 'users', 'alice', 'friends'),
    orderBy('friendSince', 'desc'),
    orderBy(documentId(), 'asc'),
    startAfter(firstPage.docs[0]),
    limit(1)
  )));
  assert.deepEqual(secondPage.docs.map((item) => item.id), ['carol']);
  await assertFails(getDocs(query(
    collection(malloryDb, 'users', 'alice', 'friends'),
    orderBy('friendSince', 'desc'),
    limit(1)
  )));
});

test('legacy inbox repair preserves conversation activity time and rejects forged ordering', async () => {
  const activityTime = new Date('2026-01-02T03:04:05.000Z');
  await seed('conversations/alice_bob', {
    participants: ['alice', 'bob'],
    createdBy: 'alice',
    lastMessage: 'An older message',
    lastSenderId: 'bob',
    createdAt: new Date('2026-01-01T03:04:05.000Z'),
    updatedAt: activityTime,
  });
  await seed('conversations/alice_mallory', {
    participants: ['alice', 'mallory'],
    createdBy: 'alice',
    lastMessage: 'Another older message',
    lastSenderId: 'mallory',
    createdAt: new Date('2026-01-01T03:04:05.000Z'),
    updatedAt: activityTime,
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  await assertSucceeds(setDoc(doc(aliceDb, 'users/alice/inbox/alice_bob'), {
    conversationId: 'alice_bob',
    participants: ['alice', 'bob'],
    otherUid: 'bob',
    lastMessage: 'An older message',
    lastSenderId: 'bob',
    updatedAt: activityTime,
  }));

  await assertFails(setDoc(doc(aliceDb, 'users/alice/inbox/alice_mallory'), {
    conversationId: 'alice_mallory',
    participants: ['alice', 'mallory'],
    otherUid: 'mallory',
    lastMessage: 'Another older message',
    lastSenderId: 'mallory',
    updatedAt: new Date('2026-01-02T04:04:05.000Z'),
  }));
});

async function submitReport(db, reportId, data) {
  // Reset the fixture to an expired window so each independent report-target
  // validation can be tested without waiting for the real cooldown.
  await seed('reportRateLimits/alice', {
    lastReportAt: new Date(Date.now() - 11 * 60 * 1000),
    lastReportId: 'previous-report',
  });
  const batch = writeBatch(db);
  batch.set(doc(db, 'reports', reportId), data);
  batch.set(doc(db, 'reportRateLimits/alice'), {
    lastReportAt: serverTimestamp(),
    lastReportId: reportId,
  });
  return batch.commit();
}

test('friend requests must use the canonical sender_recipient document ID', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  await assertSucceeds(setDoc(doc(aliceDb, 'friendRequests/alice_bob'), {
    fromUid: 'alice', toUid: 'bob', status: 'pending', createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(aliceDb, 'friendRequests/alice_bob_duplicate'), {
    fromUid: 'alice', toUid: 'bob', status: 'pending', createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(aliceDb, 'friendRequests/alice_bob_backdated'), {
    fromUid: 'alice',
    toUid: 'bob',
    status: 'pending',
    createdAt: new Date(Date.now() - 60_000),
  }));
});

test('members cannot create a reciprocal request when the other direction is already pending', async () => {
  await seed('friendRequests/bob_alice', {
    fromUid: 'bob',
    toUid: 'alice',
    status: 'pending',
    createdAt: new Date(),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  await assertFails(setDoc(doc(aliceDb, 'friendRequests/alice_bob'), {
    fromUid: 'alice',
    toUid: 'bob',
    status: 'pending',
    createdAt: serverTimestamp(),
  }));
});

test('blocked members cannot read existing friend requests in either direction', async () => {
  await seed('friendRequests/alice_bob', {
    fromUid: 'alice', toUid: 'bob', status: 'pending', createdAt: new Date(),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  // Both participants may read a request before either member blocks the other.
  await assertSucceeds(getDoc(doc(aliceDb, 'friendRequests/alice_bob')));
  await assertSucceeds(getDoc(doc(bobDb, 'friendRequests/alice_bob')));

  // A block by either participant makes the existing request unreadable to both.
  await seed('users/alice/blocked/bob', { uid: 'bob', createdAt: new Date() });
  await assertFails(getDoc(doc(aliceDb, 'friendRequests/alice_bob')));
  await assertFails(getDoc(doc(bobDb, 'friendRequests/alice_bob')));

  await seed('friendRequests/mallory_bob', {
    fromUid: 'mallory', toUid: 'bob', status: 'pending', createdAt: new Date(),
  });
  const malloryDb = testEnv.authenticatedContext('mallory').firestore();
  await seed('users/bob/blocked/mallory', { uid: 'mallory', createdAt: new Date() });
  await assertFails(getDoc(doc(malloryDb, 'friendRequests/mallory_bob')));
  await assertFails(getDoc(doc(bobDb, 'friendRequests/mallory_bob')));
});

test('members can query only pending incoming and outgoing friend requests', async () => {
  await seed('friendRequests/bob_alice', {
    fromUid: 'bob', toUid: 'alice', status: 'pending', createdAt: new Date(),
  });
  await seed('friendRequests/carol_alice', {
    fromUid: 'carol', toUid: 'alice', status: 'accepted', createdAt: new Date(),
  });
  await seed('friendRequests/alice_dave', {
    fromUid: 'alice', toUid: 'dave', status: 'pending', createdAt: new Date(),
  });
  await seed('friendRequests/alice_eve', {
    fromUid: 'alice', toUid: 'eve', status: 'rejected', createdAt: new Date(),
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const incoming = await assertSucceeds(getDocs(query(
    collection(aliceDb, 'friendRequests'),
    where('toUid', '==', 'alice'),
    where('status', '==', 'pending')
  )));
  const outgoing = await assertSucceeds(getDocs(query(
    collection(aliceDb, 'friendRequests'),
    where('fromUid', '==', 'alice'),
    where('status', '==', 'pending')
  )));

  assert.deepEqual(incoming.docs.map((item) => item.id), ['bob_alice']);
  assert.deepEqual(outgoing.docs.map((item) => item.id), ['alice_dave']);
});

test('friend request acceptance requires a server-generated response timestamp', async () => {
  await seed('friendRequests/alice_bob', {
    fromUid: 'alice', toUid: 'bob', status: 'pending',
  });
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  await assertFails(updateDoc(doc(bobDb, 'friendRequests/alice_bob'), {
    status: 'accepted',
    respondedAt: new Date(Date.now() - 60_000),
  }));

  await assertSucceeds(updateDoc(doc(bobDb, 'friendRequests/alice_bob'), {
    status: 'accepted',
    respondedAt: serverTimestamp(),
  }));
});

test('pending friend requests cannot be accepted from suspended or banned senders', async () => {
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  await seed('friendRequests/alice_bob', {
    fromUid: 'alice', toUid: 'bob', status: 'pending',
  });
  await seed('users/alice', {
    accountStatus: 'suspended',
    suspensionUntil: new Date(Date.now() + 60 * 60 * 1000),
  });
  await assertFails(updateDoc(doc(bobDb, 'friendRequests/alice_bob'), {
    status: 'accepted', respondedAt: serverTimestamp(),
  }));

  await seed('users/alice', { accountStatus: 'banned' });
  await assertFails(updateDoc(doc(bobDb, 'friendRequests/alice_bob'), {
    status: 'accepted', respondedAt: serverTimestamp(),
  }));

  await seed('users/alice', { accountStatus: 'active' });
  await assertSucceeds(updateDoc(doc(bobDb, 'friendRequests/alice_bob'), {
    status: 'accepted', respondedAt: serverTimestamp(),
  }));
});

test('friend requests require an existing active recipient account', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();

  await assertFails(setDoc(doc(aliceDb, 'friendRequests/alice_missing'), {
    fromUid: 'alice', toUid: 'missing', status: 'pending', createdAt: serverTimestamp(),
  }));

  await seed('users/suspended', {
    accountStatus: 'suspended',
    suspensionUntil: new Date(Date.now() + 60 * 60 * 1000),
  });
  await assertFails(setDoc(doc(aliceDb, 'friendRequests/alice_suspended'), {
    fromUid: 'alice', toUid: 'suspended', status: 'pending', createdAt: serverTimestamp(),
  }));

  await assertSucceeds(setDoc(doc(aliceDb, 'friendRequests/alice_bob'), {
    fromUid: 'alice', toUid: 'bob', status: 'pending', createdAt: serverTimestamp(),
  }));
});

test('friend-request notifications can only be created atomically for a real request and are private to the recipient', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const batch = writeBatch(aliceDb);
  batch.set(doc(aliceDb, 'friendRequests/alice_bob'), {
    fromUid: 'alice',
    toUid: 'bob',
    status: 'pending',
    createdAt: serverTimestamp(),
  });
  batch.set(doc(aliceDb, 'users/bob/notifications/alice_bob'), {
    type: 'friend_request',
    actorUid: 'alice',
    recipientUid: 'bob',
    requestId: 'alice_bob',
    actorName: 'Alice',
    actorUsername: 'alice',
    createdAt: serverTimestamp(),
    readAt: null,
  });
  await assertSucceeds(batch.commit());

  await assertSucceeds(getDoc(doc(bobDb, 'users/bob/notifications/alice_bob')));
  await assertFails(getDoc(doc(aliceDb, 'users/bob/notifications/alice_bob')));
  await assertSucceeds(updateDoc(doc(bobDb, 'users/bob/notifications/alice_bob'), {
    readAt: serverTimestamp(),
  }));

  await assertFails(setDoc(doc(aliceDb, 'users/mallory/notifications/fake'), {
    type: 'friend_request',
    actorUid: 'alice',
    recipientUid: 'mallory',
    requestId: 'alice_mallory',
    actorName: 'Alice',
    actorUsername: 'alice',
    createdAt: serverTimestamp(),
    readAt: null,
  }));
});

test('blocked members cannot create new notifications in either direction', async () => {
  await seed('users/alice/blocked/bob', { uid: 'bob', createdAt: new Date() });
  await seed('friendRequests/bob_alice', {
    fromUid: 'bob', toUid: 'alice', status: 'pending', createdAt: new Date(),
  });
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  await assertFails(setDoc(doc(bobDb, 'users/alice/notifications/blocked-request'), {
    type: 'friend_request', actorUid: 'bob', recipientUid: 'alice',
    requestId: 'bob_alice', actorName: 'Bob', actorUsername: 'bob',
    createdAt: serverTimestamp(), readAt: null,
  }));

  await seed('users/bob/blocked/alice', { uid: 'alice', createdAt: new Date() });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  await seed('friendRequests/alice_bob', {
    fromUid: 'alice', toUid: 'bob', status: 'pending', createdAt: new Date(),
  });
  await assertFails(setDoc(doc(aliceDb, 'users/bob/notifications/blocked-request'), {
    type: 'friend_request', actorUid: 'alice', recipientUid: 'bob',
    requestId: 'alice_bob', actorName: 'Alice', actorUsername: 'alice',
    createdAt: serverTimestamp(), readAt: null,
  }));
});

test('conversation previews must reference the real latest message', async () => {
  await seed('conversations/alice_bob', {
    participants: ['alice', 'bob'],
    createdBy: 'alice',
    lastMessage: 'Hello',
    lastSenderId: 'alice',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const conversationRef = doc(aliceDb, 'conversations/alice_bob');

  await assertFails(updateDoc(conversationRef, {
    lastMessage: 'Forged preview',
    lastSenderId: 'alice',
    lastMessageId: 'missing-message',
    updatedAt: serverTimestamp(),
  }));

  const batch = writeBatch(aliceDb);
  batch.update(conversationRef, {
    lastMessage: 'Actual new message',
    lastSenderId: 'alice',
    lastMessageId: 'actual-message',
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(aliceDb, 'conversations/alice_bob/messages/actual-message'), {
    text: 'Actual new message',
    senderId: 'alice',
    senderName: 'Alice',
    createdAt: serverTimestamp(),
    readAt: null,
  });
  await assertSucceeds(batch.commit());
});

test('disabled message notifications do not block message delivery', async () => {
  await seed('users/bob/settings/privacy', {
    whoCanMessage: 'Everyone',
    notifyMessages: false,
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const batch = writeBatch(aliceDb);

  batch.set(doc(aliceDb, 'conversations/alice_bob'), {
    participants: ['alice', 'bob'],
    createdBy: 'alice',
    lastMessage: 'Hello Bob',
    lastSenderId: 'alice',
    lastMessageId: 'first-message',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(aliceDb, 'conversations/alice_bob/messages/first-message'), {
    text: 'Hello Bob',
    senderId: 'alice',
    senderName: 'Alice',
    createdAt: serverTimestamp(),
    readAt: null,
  });
  batch.set(doc(aliceDb, 'users/alice/inbox/alice_bob'), {
    conversationId: 'alice_bob',
    participants: ['alice', 'bob'],
    otherUid: 'bob',
    lastMessage: 'Hello Bob',
    lastSenderId: 'alice',
    lastMessageId: 'first-message',
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(aliceDb, 'users/bob/inbox/alice_bob'), {
    conversationId: 'alice_bob',
    participants: ['alice', 'bob'],
    otherUid: 'alice',
    lastMessage: 'Hello Bob',
    lastSenderId: 'alice',
    lastMessageId: 'first-message',
    updatedAt: serverTimestamp(),
  });

  await assertSucceeds(batch.commit());

  // The recipient's preference suppresses only the alert, not the message.
  await assertFails(setDoc(doc(aliceDb, 'users/bob/notifications/message-alert'), {
    type: 'message',
    actorUid: 'alice',
    recipientUid: 'bob',
    actorName: 'Alice',
    actorUsername: 'alice',
    conversationId: 'alice_bob',
    messageId: 'first-message',
    createdAt: serverTimestamp(),
    readAt: null,
  }));
});

test('disabled friend-request alerts do not block requests or acceptances', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  await seed('users/bob/settings/privacy', { notifyFriendRequests: false });

  await assertSucceeds(setDoc(doc(aliceDb, 'friendRequests/alice_bob'), {
    fromUid: 'alice', toUid: 'bob', status: 'pending', createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(aliceDb, 'users/bob/notifications/request-alert'), {
    type: 'friend_request', actorUid: 'alice', recipientUid: 'bob',
    requestId: 'alice_bob', actorName: 'Alice', actorUsername: 'alice',
    createdAt: serverTimestamp(), readAt: null,
  }));

  await seed('users/alice/settings/privacy', { notifyFriendRequests: false });
  await seed('friendRequests/alice_bob', {
    fromUid: 'alice', toUid: 'bob', status: 'accepted',
  });
  await assertFails(setDoc(doc(bobDb, 'users/alice/notifications/accept-alert'), {
    type: 'friend_accept', actorUid: 'bob', recipientUid: 'alice',
    requestId: 'alice_bob', actorName: 'Bob', actorUsername: 'bob',
    createdAt: serverTimestamp(), readAt: null,
  }));
});

test('disabled Story alerts do not block a member reaction', async () => {
  await seed('users/alice/settings/privacy', { notifyStories: false });
  await seed('stories/alice-story', {
    authorId: 'alice',
    audience: 'Public',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  await assertSucceeds(setDoc(doc(bobDb, 'stories/alice-story/reactions/bob'), {
    userId: 'bob',
    emoji: '❤️',
    createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(bobDb, 'users/alice/notifications/story-alert'), {
    type: 'story_reaction',
    actorUid: 'bob',
    recipientUid: 'alice',
    storyId: 'alice-story',
    actorName: 'Bob',
    actorUsername: 'bob',
    createdAt: serverTimestamp(),
    readAt: null,
  }));
});

test('expired Stories are denied on direct reads while scoped list queries remain audience-limited', async () => {
  await seed('stories/current-public-story', {
    authorId: 'alice',
    audience: 'Public',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  await seed('stories/expired-public-story', {
    authorId: 'alice',
    audience: 'Public',
    expiresAt: new Date(Date.now() - 60 * 60 * 1000),
  });

  const bobDb = testEnv.authenticatedContext('bob').firestore();
  await assertSucceeds(getDoc(doc(bobDb, 'stories/current-public-story')));
  await assertFails(getDoc(doc(bobDb, 'stories/expired-public-story')));
  await assertSucceeds(getDocs(query(
    collection(bobDb, 'stories'),
    where('authorId', '==', 'alice'),
    where('audience', '==', 'Public'),
    where('expiresAt', '>', new Date(Date.now() + 60 * 1000))
  )));
  // List rules cannot compare query expiry filters with request.time; the client query excludes expired documents.
  const scopedWithoutExpiry = await assertSucceeds(getDocs(query(
    collection(bobDb, 'stories'),
    where('authorId', '==', 'alice'),
    where('audience', '==', 'Public')
  )));
  assert.equal(scopedWithoutExpiry.size, 2);
});

test('members can remove their own story reactions after a block or story expiry', async () => {
  await seed('stories/blocked-story', {
    authorId: 'alice',
    audience: 'Public',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  await seed('stories/expired-story', {
    authorId: 'alice',
    audience: 'Public',
    expiresAt: new Date(Date.now() - 60 * 60 * 1000),
  });
  await seed('stories/blocked-story/reactions/bob', {
    userId: 'bob', emoji: '❤️', createdAt: new Date(),
  });
  await seed('stories/expired-story/reactions/bob', {
    userId: 'bob', emoji: '👍', createdAt: new Date(),
  });
  await seed('users/alice/blocked/bob', { uid: 'bob', createdAt: new Date() });

  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const aliceDb = testEnv.authenticatedContext('alice').firestore();

  await assertSucceeds(deleteDoc(doc(bobDb, 'stories/blocked-story/reactions/bob')));
  await assertSucceeds(deleteDoc(doc(bobDb, 'stories/expired-story/reactions/bob')));

  await seed('stories/blocked-story/reactions/bob', {
    userId: 'bob', emoji: '❤️', createdAt: new Date(),
  });
  await assertFails(deleteDoc(doc(aliceDb, 'stories/blocked-story/reactions/bob')));
});

test('missing notification preferences retain enabled defaults on existing settings documents', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  await seed('users/bob/settings/privacy', { futurePosts: 'Friends' });

  const batch = writeBatch(aliceDb);
  batch.set(doc(aliceDb, 'friendRequests/alice_bob'), {
    fromUid: 'alice', toUid: 'bob', status: 'pending', createdAt: serverTimestamp(),
  });
  batch.set(doc(aliceDb, 'users/bob/notifications/alice_bob'), {
    type: 'friend_request', actorUid: 'alice', recipientUid: 'bob',
    requestId: 'alice_bob', actorName: 'Alice', actorUsername: 'alice',
    createdAt: serverTimestamp(), readAt: null,
  });
  await assertSucceeds(batch.commit());
});

test('post reactions reject unexpected fields but preserve the legacy like shape', async () => {
  await seed('posts/reaction-field-post', { authorId: 'alice', audience: 'Public' });
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  await assertSucceeds(setDoc(doc(bobDb, 'posts/reaction-field-post/likes/bob'), {
    userId: 'bob',
    createdAt: serverTimestamp(),
  }));

  await assertFails(setDoc(doc(bobDb, 'posts/reaction-field-post/likes/mallory'), {
    userId: 'mallory',
    reaction: '👍',
    isModerator: true,
    createdAt: serverTimestamp(),
  }));

  await seed('posts/invalid-reaction-post', { authorId: 'alice', audience: 'Public' });
  await assertFails(setDoc(doc(bobDb, 'posts/invalid-reaction-post/likes/bob'), {
    userId: 'bob',
    reaction: '🔥',
    createdAt: serverTimestamp(),
  }));
});

test('members can update their own legacy reaction documents missing userId', async () => {
  await seed('posts/legacy-reaction-post', { authorId: 'alice', audience: 'Public' });
  await seed('posts/legacy-reaction-post/likes/bob', {
    createdAt: new Date(),
  });
  await seed('posts/legacy-reaction-post/likes/mallory', {
    userId: 'alice',
    createdAt: new Date(),
  });
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const malloryDb = testEnv.authenticatedContext('mallory').firestore();

  await assertSucceeds(updateDoc(
    doc(bobDb, 'posts/legacy-reaction-post/likes/bob'),
    { reaction: '❤️', userId: 'bob' },
  ));
  const upgraded = await getDoc(doc(bobDb, 'posts/legacy-reaction-post/likes/bob'));
  assert.equal(upgraded.data().userId, 'bob');
  assert.equal(upgraded.data().reaction, '❤️');

  await assertFails(updateDoc(
    doc(malloryDb, 'posts/legacy-reaction-post/likes/mallory'),
    { reaction: '😂', userId: 'mallory' },
  ));
});

test('post like and comment notifications must be committed atomically with the matching activity', async () => {
  await seed('posts/like-post', { authorId: 'alice', audience: 'Public' });
  await seed('posts/comment-post', { authorId: 'alice', audience: 'Public' });
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  const likeBatch = writeBatch(bobDb);
  likeBatch.set(doc(bobDb, 'posts/like-post/likes/bob'), {
    userId: 'bob', createdAt: serverTimestamp(),
  });
  likeBatch.set(doc(bobDb, 'users/alice/notifications/like-alert'), {
    type: 'post_like', actorUid: 'bob', recipientUid: 'alice',
    actorName: 'Bob', actorUsername: 'bob', postId: 'like-post',
    createdAt: serverTimestamp(), readAt: null,
  });
  await assertSucceeds(likeBatch.commit());

  await assertFails(setDoc(doc(bobDb, 'users/alice/notifications/unmatched-like'), {
    type: 'post_like', actorUid: 'bob', recipientUid: 'alice',
    actorName: 'Bob', actorUsername: 'bob', postId: 'comment-post',
    createdAt: serverTimestamp(), readAt: null,
  }));

  const commentBatch = writeBatch(bobDb);
  commentBatch.set(doc(bobDb, 'posts/comment-post/comments/bob-comment'), {
    authorId: 'bob', authorName: 'Bob', text: 'Hello', createdAt: serverTimestamp(),
  });
  commentBatch.set(doc(bobDb, 'users/alice/notifications/comment-alert'), {
    type: 'post_comment', actorUid: 'bob', recipientUid: 'alice',
    actorName: 'Bob', actorUsername: 'bob', postId: 'comment-post',
    commentId: 'bob-comment', createdAt: serverTimestamp(), readAt: null,
  });
  await assertSucceeds(commentBatch.commit());

  await assertFails(setDoc(doc(bobDb, 'users/alice/notifications/unmatched-comment'), {
    type: 'post_comment', actorUid: 'bob', recipientUid: 'alice',
    actorName: 'Bob', actorUsername: 'bob', postId: 'comment-post',
    commentId: 'missing-comment', createdAt: serverTimestamp(), readAt: null,
  }));
});

test('comment creation permits supported display and reply fields but rejects injected fields', async () => {
  await seed('posts/public-post', { authorId: 'bob', audience: 'Public' });
  await seed('posts/public-post/comments/parent-comment', {
    authorId: 'bob', text: 'Parent', createdAt: new Date(),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();

  await assertSucceeds(setDoc(doc(aliceDb, 'posts/public-post/comments/valid-comment'), {
    authorId: 'alice',
    authorName: 'Alice',
    authorUsername: 'alice',
    text: 'A valid reply',
    createdAt: serverTimestamp(),
    parentCommentId: 'parent-comment',
  }));

  await assertFails(setDoc(doc(aliceDb, 'posts/public-post/comments/backdated-comment'), {
    authorId: 'alice',
    text: 'Backdated comment',
    createdAt: new Date(Date.now() - 60_000),
  }));

  await assertFails(setDoc(doc(aliceDb, 'posts/public-post/comments/injected-comment'), {
    authorId: 'alice',
    authorName: 'Alice',
    authorUsername: 'alice',
    text: 'Injected field',
    createdAt: serverTimestamp(),
    isModerator: true,
  }));
});

test('comments inherit the parent post audience and block restrictions', async () => {
  await seed('posts/friends-post', { authorId: 'alice', audience: 'Friends' });
  await seed('posts/friends-post/comments/alice-comment', {
    authorId: 'alice', text: 'Friends-only comment', createdAt: new Date(),
  });
  await seed('users/alice/friends/bob', { uid: 'bob' });
  await seed('users/bob/friends/alice', { uid: 'alice' });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const malloryDb = testEnv.authenticatedContext('mallory').firestore();

  await assertSucceeds(getDoc(doc(aliceDb, 'posts/friends-post/comments/alice-comment')));
  await assertSucceeds(getDoc(doc(bobDb, 'posts/friends-post/comments/alice-comment')));
  await assertFails(getDoc(doc(malloryDb, 'posts/friends-post/comments/alice-comment')));

  await seed('users/alice/blocked/mallory', { uid: 'mallory' });
  await assertFails(getDoc(doc(malloryDb, 'posts/friends-post/comments/alice-comment')));
});

test('a member can create only their own profile with their authenticated email', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await deleteDoc(doc(context.firestore(), 'users/alice'));
  });
  const aliceDb = testEnv.authenticatedContext('alice', {
    email: 'alice@example.com',
  }).firestore();

  await assertSucceeds(setDoc(doc(aliceDb, 'users/alice'), {
    fullName: 'Alice',
    username: 'alice',
    country: 'Nigeria',
    bio: '',
    photoURL: '',
    photoPublicId: '',
    coverPhotoURL: '',
    coverPhotoPublicId: '',
    invitedBy: '',
    email: 'alice@example.com',
    accountStatus: 'active',
    createdAt: new Date().toISOString(),
  }));

  await assertFails(setDoc(doc(aliceDb, 'users/alice'), {
    fullName: 'Alice',
    username: 'alice',
    country: 'Nigeria',
    bio: '',
    email: 'alice@example.com',
    accountStatus: 'active',
    isAdmin: true,
    createdAt: new Date().toISOString(),
  }));

  await assertFails(setDoc(doc(aliceDb, 'users/alice'), {
    fullName: 'Alice',
    email: 'someone-else@example.com',
    accountStatus: 'active',
  }));

  await assertFails(setDoc(doc(aliceDb, 'users/another-user'), {
    fullName: 'Alice',
    email: 'alice@example.com',
    accountStatus: 'active',
  }));
});


test('profile media metadata is preserved and replaced only for newly uploaded images', async () => {
  const current = {
    photoURL: 'https://res.cloudinary.com/demo/image/upload/old-avatar.jpg',
    photoPublicId: 'faceboom/profiles/old-avatar',
    coverPhotoURL: 'https://res.cloudinary.com/demo/image/upload/old-cover.jpg',
    coverPhotoPublicId: 'faceboom/covers/old-cover',
  };
  assert.deepEqual(mergeProfileMedia(current), current);
  assert.deepEqual(mergeProfileMedia({ ...current, uploadedPhoto: {
    url: 'https://res.cloudinary.com/demo/image/upload/new-avatar.jpg',
    publicId: 'faceboom/profiles/new-avatar',
  }}), {
    photoURL: 'https://res.cloudinary.com/demo/image/upload/new-avatar.jpg',
    photoPublicId: 'faceboom/profiles/new-avatar',
    coverPhotoURL: current.coverPhotoURL,
    coverPhotoPublicId: current.coverPhotoPublicId,
  });
  assert.deepEqual(mergeProfileMedia({ ...current, uploadedCover: {
    url: 'https://res.cloudinary.com/demo/image/upload/new-cover.jpg',
    publicId: 'faceboom/covers/new-cover',
  }}), {
    photoURL: current.photoURL,
    photoPublicId: current.photoPublicId,
    coverPhotoURL: 'https://res.cloudinary.com/demo/image/upload/new-cover.jpg',
    coverPhotoPublicId: 'faceboom/covers/new-cover',
  });
  assert.throws(() => mergeProfileMedia({ ...current, uploadedPhoto: {
    url: 'https://example.com/avatar.jpg',
  }}), /valid URL and public ID/);
});

test('members can update profile fields but cannot change the stored authentication email', async () => {
  await seed('users/alice', {
    fullName: 'Alice',
    username: 'alice',
    country: 'Nigeria',
    bio: '',
    email: 'alice@example.com',
    accountStatus: 'active',
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();

  await assertSucceeds(updateDoc(doc(aliceDb, 'users/alice'), {
    bio: 'Hello FACEBOOM',
    photoPublicId: 'faceboom/profiles/alice-avatar',
    coverPhotoPublicId: 'faceboom/covers/alice-cover',
  }));
  await assertFails(setDoc(doc(aliceDb, 'publicProfiles/alice'), {
    uid: 'alice',
    fullName: 'Alice',
    photoURL: 'https://res.cloudinary.com/demo/avatar.jpg',
    photoPublicId: 'faceboom/profiles/alice-avatar',
  }));
  await assertFails(updateDoc(doc(aliceDb, 'users/alice'), {
    email: 'attacker@example.com',
  }));
});

test('username claims can only be created and maintained by their owner', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  await assertSucceeds(setDoc(doc(aliceDb, 'usernameClaims/alice_123'), {
    uid: 'alice',
    createdAt: serverTimestamp(),
  }));

  // Signed-in members can check an exact username claim, but cannot enumerate claims.
  await assertSucceeds(getDoc(doc(bobDb, 'usernameClaims/alice_123')));
  await assertFails(getDocs(collection(bobDb, 'usernameClaims')));

  // Another member cannot create a claim in Alice's name or take her claim.
  await assertFails(setDoc(doc(bobDb, 'usernameClaims/fake_name'), {
    uid: 'alice',
    createdAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(bobDb, 'usernameClaims/alice_123'), {
    uid: 'bob',
  }));

  // The owner may update their own claim and release it.
  await assertSucceeds(updateDoc(doc(aliceDb, 'usernameClaims/alice_123'), {
    uid: 'alice',
  }));
  await assertSucceeds(deleteDoc(doc(aliceDb, 'usernameClaims/alice_123')));
});

test('username claim timestamps cannot be forged or rewritten', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();

  await assertFails(setDoc(doc(aliceDb, 'usernameClaims/backdated_claim'), {
    uid: 'alice',
    createdAt: new Date(Date.now() - 60_000),
  }));

  await assertSucceeds(setDoc(doc(aliceDb, 'usernameClaims/valid_claim'), {
    uid: 'alice',
    createdAt: serverTimestamp(),
  }));

  await assertFails(updateDoc(doc(aliceDb, 'usernameClaims/valid_claim'), {
    createdAt: new Date(Date.now() + 60_000),
  }));
});

test('username claim creation requires an active matching account', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  await seed('users/bob', { accountStatus: 'suspended' });
  await assertFails(setDoc(doc(bobDb, 'usernameClaims/bob_name'), {
    uid: 'bob',
    createdAt: serverTimestamp(),
  }));

  await assertFails(setDoc(doc(aliceDb, 'usernameClaims/not_alice'), {
    uid: 'mallory',
    createdAt: serverTimestamp(),
  }));
});

test('public profile directory writes contain only searchable public fields', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();

  await assertSucceeds(setDoc(doc(aliceDb, 'publicProfiles/alice'), {
    uid: 'alice',
    fullName: 'Alice',
    username: 'alice',
    photoURL: '',
    coverPhotoURL: '',
    updatedAt: serverTimestamp(),
  }));

  await assertFails(setDoc(doc(aliceDb, 'publicProfiles/alice-with-private-fields'), {
    uid: 'alice-with-private-fields',
    fullName: 'Alice',
    username: 'alice',
    photoURL: '',
    coverPhotoURL: '',
    country: 'Nigeria',
    bio: 'This belongs in the private profile-details document',
    gender: 'Female',
    updatedAt: serverTimestamp(),
  }));
});

test('a member can read a public profile unless either member has blocked the other', async () => {
  await seed('publicProfiles/bob', { uid: 'bob', fullName: 'Bob' });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  await assertSucceeds(getDoc(doc(aliceDb, 'publicProfiles/bob')));

  await seed('users/bob/blocked/alice', { uid: 'alice' });
  await assertFails(getDoc(doc(aliceDb, 'publicProfiles/bob')));
});

test('profile details respect the owner audience while the public directory remains searchable', async () => {
  await seed('publicProfiles/alice', {
    uid: 'alice', fullName: 'Alice', username: 'alice', photoURL: '', coverPhotoURL: '',
  });
  await seed('users/alice/settings/privacy', { profileDetails: 'Friends' });
  await seed('profileDetails/alice', {
    country: 'Nigeria', bio: 'Private details', audience: 'Friends', updatedAt: new Date(),
  });
  await seed('users/alice/friends/bob', { uid: 'bob' });
  await seed('users/bob/friends/alice', { uid: 'alice' });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const malloryDb = testEnv.authenticatedContext('mallory').firestore();

  await assertSucceeds(getDoc(doc(malloryDb, 'publicProfiles/alice')));
  await assertSucceeds(getDoc(doc(bobDb, 'profileDetails/alice')));
  await assertFails(getDoc(doc(malloryDb, 'profileDetails/alice')));
  await assertSucceeds(getDoc(doc(aliceDb, 'profileDetails/alice')));

  await seed('users/alice/settings/privacy', { profileDetails: 'Only me' });
  await assertFails(getDoc(doc(bobDb, 'profileDetails/alice')));
  await assertSucceeds(getDoc(doc(aliceDb, 'profileDetails/alice')));

  await seed('users/alice/settings/privacy', { profileDetails: 'Public' });
  await assertSucceeds(getDoc(doc(malloryDb, 'profileDetails/alice')));
});

test('profile details can only be created and updated by their active owner with the allowed fields', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  await assertSucceeds(setDoc(doc(aliceDb, 'profileDetails/alice'), {
    country: 'Nigeria',
    gender: 'Female',
    bio: 'Hello FACEBOOM',
    audience: 'Friends',
    updatedAt: serverTimestamp(),
  }));

  await assertSucceeds(updateDoc(doc(aliceDb, 'profileDetails/alice'), {
    bio: 'Updated biography',
    updatedAt: serverTimestamp(),
  }));

  await assertFails(setDoc(doc(bobDb, 'profileDetails/alice'), {
    country: 'Nigeria',
    bio: 'Forged details',
    audience: 'Public',
    updatedAt: serverTimestamp(),
  }));

  await assertFails(updateDoc(doc(aliceDb, 'profileDetails/alice'), {
    audience: 'Everyone',
    updatedAt: serverTimestamp(),
  }));

  await assertFails(updateDoc(doc(aliceDb, 'profileDetails/alice'), {
    gender: 'Not a supported value',
    updatedAt: serverTimestamp(),
  }));

  await assertFails(deleteDoc(doc(aliceDb, 'profileDetails/alice')));
});

test('friend records accept supported profile fields and reject injected fields', async () => {
  await seed('friendRequests/bob_alice', {
    fromUid: 'bob', toUid: 'alice', status: 'pending',
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const batch = writeBatch(aliceDb);
  batch.update(doc(aliceDb, 'friendRequests/bob_alice'), {
    status: 'accepted', respondedAt: serverTimestamp(),
  });
  batch.set(doc(aliceDb, 'users/alice/friends/bob'), {
    uid: 'bob', fullName: 'Bob', username: 'bob',
    country: 'Nigeria', bio: '', photoURL: '', coverPhotoURL: '',
    friendSince: serverTimestamp(),
  });
  batch.set(doc(aliceDb, 'users/bob/friends/alice'), {
    uid: 'alice', fullName: 'Alice', username: 'alice',
    country: 'Nigeria', bio: '', photoURL: '', coverPhotoURL: '',
    friendSince: serverTimestamp(),
  });
  await assertSucceeds(batch.commit());

  const bobDb = testEnv.authenticatedContext('bob').firestore();
  await assertFails(updateDoc(doc(bobDb, 'users/alice/friends/bob'), {
    fullName: 'Forged Bob',
  }));
  await assertFails(updateDoc(doc(aliceDb, 'users/alice/friends/bob'), {
    fullName: 'Changed Bob',
  }));

  await seed('friendRequests/mallory_alice', {
    fromUid: 'mallory', toUid: 'alice', status: 'pending',
  });
  const badBatch = writeBatch(aliceDb);
  badBatch.update(doc(aliceDb, 'friendRequests/mallory_alice'), {
    status: 'accepted', respondedAt: serverTimestamp(),
  });
  badBatch.set(doc(aliceDb, 'users/alice/friends/mallory'), {
    uid: 'mallory', fullName: 'Mallory', isModerator: true,
  });
  badBatch.set(doc(aliceDb, 'users/mallory/friends/alice'), { uid: 'alice' });
  await assertFails(badBatch.commit());
});

test('friends-list visibility follows the owner setting and respects friendship and blocks', async () => {
  await seed('users/alice/friends/bob', { uid: 'bob', fullName: 'Bob', username: 'bob' });
  await seed('users/alice/friends/mallory', { uid: 'mallory', fullName: 'Mallory', username: 'mallory' });
  await seed('users/bob/friends/alice', { uid: 'alice' });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const malloryDb = testEnv.authenticatedContext('mallory').firestore();

  // Missing settings default to private; the owner can still see their own list.
  await assertSucceeds(getDocs(collection(aliceDb, 'users/alice/friends')));
  await assertFails(getDoc(doc(bobDb, 'users/alice/friends/bob')));

  await seed('users/alice/settings/privacy', { friendsList: 'Public' });
  await assertSucceeds(getDoc(doc(malloryDb, 'users/alice/friends/bob')));
  await assertSucceeds(getDocs(collection(malloryDb, 'users/alice/friends')));

  await seed('users/alice/settings/privacy', { friendsList: 'Friends' });
  await assertSucceeds(getDoc(doc(bobDb, 'users/alice/friends/bob')));
  await assertFails(getDoc(doc(malloryDb, 'users/alice/friends/bob')));

  await seed('users/alice/settings/privacy', { friendsList: 'Only me' });
  await assertFails(getDoc(doc(bobDb, 'users/alice/friends/bob')));
  await assertSucceeds(getDoc(doc(aliceDb, 'users/alice/friends/bob')));

  await seed('users/alice/settings/privacy', { friendsList: 'Public' });
  await seed('users/alice/blocked/mallory', { uid: 'mallory' });
  await assertFails(getDoc(doc(malloryDb, 'users/alice/friends/bob')));
});

test('post audience is enforced for direct reads and scoped feed queries', async () => {
  await seed('users/alice/settings/privacy', { futurePosts: 'Friends' });
  await seed('users/alice/friends/bob', { uid: 'bob' });
  await seed('users/bob/friends/alice', { uid: 'alice' });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const malloryDb = testEnv.authenticatedContext('mallory').firestore();

  await assertSucceeds(setDoc(doc(aliceDb, 'posts/friends-post'), {
    authorId: 'alice', text: 'Friends only', audience: 'Friends', createdAt: serverTimestamp(),
  }));
  await assertSucceeds(getDoc(doc(bobDb, 'posts/friends-post')));
  await assertFails(getDoc(doc(malloryDb, 'posts/friends-post')));
  await assertSucceeds(getDocs(query(
    collection(bobDb, 'posts'),
    where('authorId', '==', 'alice'),
    where('audience', 'in', ['Friends', 'Friends of friends'])
  )));
  await assertFails(getDocs(collection(malloryDb, 'posts')));

  await seed('users/alice/settings/privacy', { futurePosts: 'Public' });
  await assertSucceeds(setDoc(doc(aliceDb, 'posts/public-post'), {
    authorId: 'alice', text: 'Public', audience: 'Public', createdAt: serverTimestamp(),
  }));
  await assertSucceeds(getDoc(doc(malloryDb, 'posts/public-post')));
  await assertSucceeds(getDocs(query(
    collection(malloryDb, 'posts'),
    where('audience', '==', 'Public'),
    orderBy('createdAt', 'desc')
  )));

  await seed('users/alice/settings/privacy', { futurePosts: 'Only me' });
  await assertSucceeds(setDoc(doc(aliceDb, 'posts/private-post'), {
    authorId: 'alice', text: 'Private', audience: 'Only me', createdAt: serverTimestamp(),
  }));
  await assertFails(getDoc(doc(bobDb, 'posts/private-post')));
});

test('new posts default to Public when no saved privacy document exists', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const malloryDb = testEnv.authenticatedContext('mallory').firestore();

  await assertSucceeds(setDoc(doc(aliceDb, 'posts/default-public-post'), {
    authorId: 'alice',
    text: 'Default public post',
    audience: 'Public',
    createdAt: serverTimestamp(),
  }));
  await assertSucceeds(getDoc(doc(malloryDb, 'posts/default-public-post')));
  await assertSucceeds(getDocs(query(
    collection(malloryDb, 'posts'),
    where('audience', '==', 'Public')
  )));
});

test('post creation accepts supported media and repost fields but rejects injected fields', async () => {
  await seed('users/alice/settings/privacy', { futurePosts: 'Public' });
  await seed('posts/source-public-post', { authorId: 'bob', audience: 'Public' });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();

  await assertSucceeds(setDoc(doc(aliceDb, 'posts/valid-media-post'), {
    authorId: 'alice',
    authorName: 'Alice',
    authorUsername: 'alice',
    authorPhotoURL: '',
    text: 'Photo post',
    audience: 'Public',
    createdAt: serverTimestamp(),
    mediaUrl: 'https://res.cloudinary.com/example/image/upload/photo.jpg',
    mediaType: 'image',
    mediaPublicId: 'faceboom/photo',
  }));

  await assertSucceeds(setDoc(doc(aliceDb, 'posts/valid-repost'), {
    authorId: 'alice',
    authorName: 'Alice',
    authorUsername: 'alice',
    authorPhotoURL: '',
    text: 'Sharing this',
    audience: 'Public',
    createdAt: serverTimestamp(),
    sharedPost: { postId: 'source-public-post' },
  }));

  await assertFails(setDoc(doc(aliceDb, 'posts/backdated-post'), {
    authorId: 'alice',
    text: 'Backdated post',
    audience: 'Public',
    createdAt: new Date(Date.now() - 60_000),
  }));

  await assertFails(setDoc(doc(aliceDb, 'posts/injected-post'), {
    authorId: 'alice',
    text: 'Injected field',
    audience: 'Public',
    createdAt: serverTimestamp(),
    isPinnedByModerator: true,
  }));
});

test('post creation cannot forge a wider audience than the saved privacy setting', async () => {
  await seed('users/alice/settings/privacy', { futurePosts: 'Only me' });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  await assertFails(setDoc(doc(aliceDb, 'posts/forged-public-post'), {
    authorId: 'alice', text: 'Forged', audience: 'Public', createdAt: serverTimestamp(),
  }));
});

test('inbox summaries cannot attribute the latest message to a non-participant', async () => {
  const activityTime = new Date('2026-01-02T03:04:05.000Z');
  await seed('conversations/alice_bob', {
    participants: ['alice', 'bob'],
    createdBy: 'alice',
    lastMessage: 'Hello',
    lastSenderId: 'alice',
    createdAt: new Date('2026-01-01T03:04:05.000Z'),
    updatedAt: activityTime,
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();

  await assertFails(setDoc(doc(aliceDb, 'users/alice/inbox/alice_bob'), {
    conversationId: 'alice_bob',
    participants: ['alice', 'bob'],
    otherUid: 'bob',
    lastMessage: 'Forged sender',
    lastSenderId: 'mallory',
    updatedAt: serverTimestamp(),
  }));

  await assertFails(setDoc(doc(aliceDb, 'users/alice/inbox/alice_bob'), {
    conversationId: 'alice_bob',
    participants: ['alice', 'bob'],
    otherUid: 'bob',
    lastMessage: 'Forged preview text',
    lastSenderId: 'alice',
    updatedAt: serverTimestamp(),
  }));

  await assertSucceeds(setDoc(doc(aliceDb, 'users/alice/inbox/alice_bob'), {
    conversationId: 'alice_bob',
    participants: ['alice', 'bob'],
    otherUid: 'bob',
    lastMessage: 'Hello',
    lastSenderId: 'alice',
    updatedAt: activityTime,
  }));
});

test('the owner can read the inbox in bounded cursor pages and other members are denied', async () => {
  const olderAt = new Date('2026-01-01T00:00:00.000Z');
  const newerAt = new Date('2026-01-02T00:00:00.000Z');
  await seed('conversations/alice_bob', {
    participants: ['alice', 'bob'],
    createdBy: 'alice',
    lastMessage: 'Hello Bob',
    lastSenderId: 'alice',
    createdAt: olderAt,
    updatedAt: olderAt,
  });
  await seed('conversations/alice_carol', {
    participants: ['alice', 'carol'],
    createdBy: 'alice',
    lastMessage: 'Hello Carol',
    lastSenderId: 'alice',
    createdAt: newerAt,
    updatedAt: newerAt,
  });
  await seed('users/alice/inbox/alice_bob', {
    conversationId: 'alice_bob',
    participants: ['alice', 'bob'],
    otherUid: 'bob',
    lastMessage: 'Hello Bob',
    lastSenderId: 'alice',
    updatedAt: olderAt,
  });
  await seed('users/alice/inbox/alice_carol', {
    conversationId: 'alice_carol',
    participants: ['alice', 'carol'],
    otherUid: 'carol',
    lastMessage: 'Hello Carol',
    lastSenderId: 'alice',
    updatedAt: newerAt,
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const firstPage = await assertSucceeds(getDocs(query(
    collection(aliceDb, 'users', 'alice', 'inbox'),
    orderBy('updatedAt', 'desc'),
    limit(1)
  )));
  assert.deepEqual(firstPage.docs.map((item) => item.id), ['alice_carol']);
  const secondPage = await assertSucceeds(getDocs(query(
    collection(aliceDb, 'users', 'alice', 'inbox'),
    orderBy('updatedAt', 'desc'),
    startAfter(firstPage.docs[0]),
    limit(1)
  )));
  assert.deepEqual(secondPage.docs.map((item) => item.id), ['alice_bob']);
  await assertFails(getDocs(query(
    collection(bobDb, 'users', 'alice', 'inbox'),
    orderBy('updatedAt', 'desc'),
    limit(1)
  )));
  await assertSucceeds(getDoc(doc(aliceDb, 'conversations/alice_bob')));
});

test('blocking either participant denies conversation and message-history reads', async () => {
  await seed('conversations/alice_bob', {
    participants: ['alice', 'bob'],
    createdBy: 'alice',
    lastMessage: 'Hello',
    lastSenderId: 'alice',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await seed('conversations/alice_bob/messages/message-1', {
    text: 'Hello',
    senderId: 'alice',
    senderName: 'Alice',
    createdAt: new Date(),
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  await assertSucceeds(getDoc(doc(aliceDb, 'conversations/alice_bob')));
  await assertSucceeds(getDoc(doc(aliceDb, 'conversations/alice_bob/messages/message-1')));

  await seed('users/bob/blocked/alice', { uid: 'alice' });
  await assertFails(getDoc(doc(aliceDb, 'conversations/alice_bob')));
  await assertFails(getDoc(doc(aliceDb, 'conversations/alice_bob/messages/message-1')));
});

test('blocking prevents new likes and comments on the other member posts', async () => {
  await seed('posts/post-2', { authorId: 'bob', text: 'Post' });
  await seed('posts/post-3', { authorId: 'bob', text: 'Another post' });
  await seed('users/alice/friends/bob', { uid: 'bob' });
  await seed('users/bob/friends/alice', { uid: 'alice' });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();

  await assertSucceeds(setDoc(doc(aliceDb, 'posts/post-2/likes/alice'), {
    userId: 'alice',
    createdAt: serverTimestamp(),
  }));
  await assertSucceeds(setDoc(doc(aliceDb, 'posts/post-2/comments/comment-before-block'), {
    authorId: 'alice',
    text: 'A valid comment',
    createdAt: serverTimestamp(),
  }));

  await seed('users/bob/blocked/alice', { uid: 'alice' });
  await assertFails(getDocs(collection(aliceDb, 'posts/post-2/likes')));
  await assertFails(getDocs(collection(aliceDb, 'posts/post-2/comments')));
  await assertFails(setDoc(doc(aliceDb, 'posts/post-3/likes/alice'), {
    userId: 'alice',
    createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(aliceDb, 'posts/post-2/comments/comment-after-block'), {
    authorId: 'alice',
    text: 'This should be denied',
    createdAt: serverTimestamp(),
  }));
});

test('blocking prevents new friend requests and new messages', async () => {
  await seed('conversations/alice_bob', {
    participants: ['alice', 'bob'],
    createdBy: 'alice',
    lastMessage: 'Hello',
    lastSenderId: 'alice',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();

  await assertSucceeds(setDoc(doc(aliceDb, 'friendRequests/alice_bob'), {
    fromUid: 'alice',
    toUid: 'bob',
    status: 'pending',
    createdAt: serverTimestamp(),
  }));

  await assertSucceeds(setDoc(doc(aliceDb, 'conversations/alice_bob/messages/message-before-block'), {
    text: 'Hello',
    senderId: 'alice',
    senderName: 'Alice',
    createdAt: serverTimestamp(),
  }));

  await seed('users/bob/blocked/alice', { uid: 'alice' });

  await assertFails(setDoc(doc(aliceDb, 'friendRequests/alice_bob-2'), {
    fromUid: 'alice',
    toUid: 'bob',
    status: 'pending',
    createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(aliceDb, 'conversations/alice_bob/messages/message-after-block'), {
    text: 'This should be denied',
    senderId: 'alice',
    senderName: 'Alice',
    createdAt: serverTimestamp(),
  }));
});

test('friend requests reject unexpected fields and invalid profile metadata', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  await seed('users/charlie', { accountStatus: 'active' });

  await assertSucceeds(setDoc(doc(aliceDb, 'friendRequests/alice_bob'), {
    fromUid: 'alice', toUid: 'bob', status: 'pending',
    fromName: 'Alice', fromUsername: 'alice',
    fromPhotoURL: '', fromCountry: 'Nigeria',
    toName: 'Bob', toUsername: 'bob',
    createdAt: serverTimestamp(),
  }));

  await assertFails(setDoc(doc(aliceDb, 'friendRequests/alice_mallory'), {
    fromUid: 'alice', toUid: 'mallory', status: 'pending',
    admin: true,
    createdAt: serverTimestamp(),
  }));

  await assertFails(setDoc(doc(aliceDb, 'friendRequests/alice_mod'), {
    fromUid: 'alice', toUid: 'mod', status: 'pending',
    fromName: 'A'.repeat(121),
    createdAt: serverTimestamp(),
  }));

  await assertFails(setDoc(doc(aliceDb, 'friendRequests/alice_charlie'), {
    fromUid: 'alice', toUid: 'charlie', status: 'pending',
    fromPhotoURL: { url: 'https://example.com/photo.jpg' },
    createdAt: serverTimestamp(),
  }));
});

test('friend-request audience settings are enforced for incoming requests', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  await seed('users/charlie', { accountStatus: 'active' });

  // Existing accounts without a saved preference retain the Everyone default.
  await assertSucceeds(setDoc(doc(aliceDb, 'friendRequests/alice_bob'), {
    fromUid: 'alice', toUid: 'bob', status: 'pending', createdAt: serverTimestamp(),
  }));

  // Everyone explicitly permits a request.
  await seed('users/mod/settings/privacy', { whoCanSendRequests: 'Everyone' });
  await assertSucceeds(setDoc(doc(aliceDb, 'friendRequests/alice_mod'), {
    fromUid: 'alice', toUid: 'mod', status: 'pending', createdAt: serverTimestamp(),
  }));

  // No one blocks new requests at the database boundary.
  await seed('users/mallory/settings/privacy', { whoCanSendRequests: 'No one' });
  await assertFails(setDoc(doc(aliceDb, 'friendRequests/alice_mallory'), {
    fromUid: 'alice', toUid: 'mallory', status: 'pending', createdAt: serverTimestamp(),
  }));

  // Friends of friends is deliberately fail-closed until mutual-friend
  // matching can be performed by a trusted backend.
  await seed('users/charlie/settings/privacy', { whoCanSendRequests: 'Friends of friends' });
  await assertFails(setDoc(doc(aliceDb, 'friendRequests/alice_charlie'), {
    fromUid: 'alice', toUid: 'charlie', status: 'pending', createdAt: serverTimestamp(),
  }));
});

test('blocking can remove both friendship records and friend requests', async () => {
  await seed('users/alice/friends/bob', { uid: 'bob' });
  await seed('users/bob/friends/alice', { uid: 'alice' });
  await seed('friendRequests/alice_bob', {
    fromUid: 'alice', toUid: 'bob', status: 'pending',
  });
  await seed('friendRequests/bob_alice', {
    fromUid: 'bob', toUid: 'alice', status: 'accepted',
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const batch = writeBatch(aliceDb);
  batch.set(doc(aliceDb, 'users/alice/blocked/bob'), {
    uid: 'bob', fullName: 'Bob', createdAt: serverTimestamp(),
  });
  batch.set(doc(aliceDb, 'users/bob/blockedBy/alice'), {
    uid: 'alice', createdAt: serverTimestamp(),
  });
  batch.delete(doc(aliceDb, 'users/alice/friends/bob'));
  batch.delete(doc(aliceDb, 'users/bob/friends/alice'));
  batch.delete(doc(aliceDb, 'friendRequests/alice_bob'));
  batch.delete(doc(aliceDb, 'friendRequests/bob_alice'));

  await assertSucceeds(batch.commit());
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    for (const path of [
      'users/alice/friends/bob',
      'users/bob/friends/alice',
      'friendRequests/alice_bob',
      'friendRequests/bob_alice',
    ]) {
      const snapshot = await getDoc(doc(db, path));
      if (snapshot.exists()) throw new Error(`Expected ${path} to be removed by blocking`);
    }
  });
});

test('block records require server-generated creation timestamps', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();

  const badBlock = writeBatch(aliceDb);
  badBlock.set(doc(aliceDb, 'users/alice/blocked/bob'), {
    uid: 'bob',
    createdAt: new Date(Date.now() - 60_000),
  });
  badBlock.set(doc(aliceDb, 'users/bob/blockedBy/alice'), {
    uid: 'alice',
    createdAt: new Date(Date.now() - 60_000),
  });
  await assertFails(badBlock.commit());

  const validBlock = writeBatch(aliceDb);
  validBlock.set(doc(aliceDb, 'users/alice/blocked/bob'), {
    uid: 'bob',
    createdAt: serverTimestamp(),
  });
  validBlock.set(doc(aliceDb, 'users/bob/blockedBy/alice'), {
    uid: 'alice',
    createdAt: serverTimestamp(),
  });
  await assertSucceeds(validBlock.commit());
});

test('a block batch can remove both inbox summaries atomically', async () => {
  await seed('conversations/alice_bob', {
    participants: ['alice', 'bob'],
    createdBy: 'alice',
    lastMessage: 'Hello',
    lastSenderId: 'alice',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const aliceInbox = {
    conversationId: 'alice_bob',
    participants: ['alice', 'bob'],
    otherUid: 'bob',
    lastMessage: 'Hello',
    lastSenderId: 'alice',
    updatedAt: new Date(),
  };
  const bobInbox = { ...aliceInbox, otherUid: 'alice' };
  await seed('users/alice/inbox/alice_bob', aliceInbox);
  await seed('users/bob/inbox/alice_bob', bobInbox);

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const batch = writeBatch(aliceDb);
  batch.set(doc(aliceDb, 'users/alice/blocked/bob'), {
    uid: 'bob',
    createdAt: serverTimestamp(),
  });
  batch.set(doc(aliceDb, 'users/bob/blockedBy/alice'), {
    uid: 'alice',
    createdAt: serverTimestamp(),
  });
  batch.delete(doc(aliceDb, 'users/alice/inbox/alice_bob'));
  batch.delete(doc(aliceDb, 'users/bob/inbox/alice_bob'));

  await assertSucceeds(batch.commit());
  await assertFails(getDoc(doc(aliceDb, 'conversations/alice_bob')));
});



test('a persisted block allows later cleanup of both inbox summaries', async () => {
  await seed('conversations/alice_bob', {
    participants: ['alice', 'bob'],
    createdBy: 'alice',
    lastMessage: 'Hello',
    lastSenderId: 'alice',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const summary = {
    conversationId: 'alice_bob',
    participants: ['alice', 'bob'],
    lastMessage: 'Hello',
    lastSenderId: 'alice',
    updatedAt: new Date(),
  };
  await seed('users/alice/inbox/alice_bob', { ...summary, otherUid: 'bob' });
  await seed('users/bob/inbox/alice_bob', { ...summary, otherUid: 'alice' });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const block = writeBatch(aliceDb);
  block.set(doc(aliceDb, 'users/alice/blocked/bob'), {
    uid: 'bob',
    createdAt: serverTimestamp(),
  });
  block.set(doc(aliceDb, 'users/bob/blockedBy/alice'), {
    uid: 'alice',
    createdAt: serverTimestamp(),
  });
  await assertSucceeds(block.commit());

  const cleanup = writeBatch(aliceDb);
  cleanup.delete(doc(aliceDb, 'users/alice/inbox/alice_bob'));
  cleanup.delete(doc(aliceDb, 'users/bob/inbox/alice_bob'));
  await assertSucceeds(cleanup.commit());
  await assertFails(getDoc(doc(aliceDb, 'conversations/alice_bob')));
});


test('block mirrors are visible only to the blocked member and cannot be forged', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();

  // A primary block record cannot be created without its matching mirror.
  const primaryOnly = writeBatch(aliceDb);
  primaryOnly.set(doc(aliceDb, 'users/alice/blocked/bob'), {
    uid: 'bob',
    createdAt: serverTimestamp(),
  });
  await assertFails(primaryOnly.commit());

  const batch = writeBatch(aliceDb);
  batch.set(doc(aliceDb, 'users/alice/blocked/bob'), {
    uid: 'bob',
    createdAt: serverTimestamp(),
  });
  batch.set(doc(aliceDb, 'users/bob/blockedBy/alice'), {
    uid: 'alice',
    createdAt: serverTimestamp(),
  });
  await assertSucceeds(batch.commit());

  const bobDb = testEnv.authenticatedContext('bob').firestore();
  await assertSucceeds(getDoc(doc(bobDb, 'users/bob/blockedBy/alice')));
  await assertFails(getDoc(doc(aliceDb, 'users/bob/blockedBy/alice')));

  const malloryDb = testEnv.authenticatedContext('mallory').firestore();
  await assertFails(setDoc(doc(malloryDb, 'users/bob/blockedBy/alice'), {
    uid: 'alice',
    createdAt: serverTimestamp(),
  }));

  const removeOnlyPrimary = writeBatch(aliceDb);
  removeOnlyPrimary.delete(doc(aliceDb, 'users/alice/blocked/bob'));
  await assertFails(removeOnlyPrimary.commit());

  const removeOnlyMirror = writeBatch(aliceDb);
  removeOnlyMirror.delete(doc(aliceDb, 'users/bob/blockedBy/alice'));
  await assertFails(removeOnlyMirror.commit());

  const unblock = writeBatch(aliceDb);
  unblock.delete(doc(aliceDb, 'users/alice/blocked/bob'));
  unblock.delete(doc(aliceDb, 'users/bob/blockedBy/alice'));
  await assertSucceeds(unblock.commit());
});

test('report cooldown is atomic and prevents multiple reports in one batch', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  await seed('users/bob', { accountStatus: 'active' });
  const first = writeBatch(aliceDb);
  first.set(doc(aliceDb, 'reports/cooldown-first'), {
    reporterId: 'alice', targetUid: 'bob', contentType: 'account', contentId: 'bob',
    reason: 'spam', details: '', status: 'open', createdAt: serverTimestamp(),
  });
  first.set(doc(aliceDb, 'reportRateLimits/alice'), {
    lastReportAt: serverTimestamp(), lastReportId: 'cooldown-first',
  });
  await assertSucceeds(first.commit());

  const tooSoon = writeBatch(aliceDb);
  tooSoon.set(doc(aliceDb, 'reports/cooldown-second'), {
    reporterId: 'alice', targetUid: 'bob', contentType: 'account', contentId: 'bob',
    reason: 'spam', details: '', status: 'open', createdAt: serverTimestamp(),
  });
  tooSoon.set(doc(aliceDb, 'reportRateLimits/alice'), {
    lastReportAt: serverTimestamp(), lastReportId: 'cooldown-second',
  });
  await assertFails(tooSoon.commit());

  await seed('reportRateLimits/alice', {
    lastReportAt: new Date(Date.now() - 11 * 60 * 1000),
    lastReportId: 'expired-window',
  });
  const multi = writeBatch(aliceDb);
  multi.set(doc(aliceDb, 'reports/cooldown-batch-a'), {
    reporterId: 'alice', targetUid: 'bob', contentType: 'account', contentId: 'bob',
    reason: 'spam', details: '', status: 'open', createdAt: serverTimestamp(),
  });
  multi.set(doc(aliceDb, 'reports/cooldown-batch-b'), {
    reporterId: 'alice', targetUid: 'bob', contentType: 'account', contentId: 'bob',
    reason: 'spam', details: '', status: 'open', createdAt: serverTimestamp(),
  });
  multi.set(doc(aliceDb, 'reportRateLimits/alice'), {
    lastReportAt: serverTimestamp(), lastReportId: 'cooldown-batch-a',
  });
  await assertFails(multi.commit());
});

test('legacy report documents containing moderator-only notes are hidden from reporters', async () => {
  await seed('reports/legacy-private-note-report', {
    reporterId: 'alice',
    targetUid: 'bob',
    contentType: 'account',
    contentId: 'bob',
    reason: 'harassment',
    details: 'A reported incident.',
    status: 'reviewing',
    moderatorNote: 'Legacy internal note; never expose to reporter.',
    createdAt: new Date(),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const moderatorDb = testEnv.authenticatedContext('mod', { moderator: true }).firestore();

  // Firestore returns complete documents, so deny this legacy document to its
  // reporter until its note is migrated to the moderator-only notes collection.
  await assertFails(getDoc(doc(aliceDb, 'reports/legacy-private-note-report')));
  await assertSucceeds(getDoc(doc(moderatorDb, 'reports/legacy-private-note-report')));
});

test('reports are private to their reporter and moderators, and only moderators can update them', async () => {
  await seed('reports/report-1', {
    reporterId: 'alice',
    targetUid: 'bob',
    contentType: 'account',
    contentId: 'bob',
    reason: 'harassment',
    details: 'Repeated abusive messages',
    status: 'open',
    createdAt: new Date(),
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const moderatorDb = testEnv.authenticatedContext('mod', { moderator: true }).firestore();

  await seed('posts/post-bob', { authorId: 'bob', audience: 'Public' });
  await seed('posts/post-bob/comments/comment-bob', { authorId: 'bob', text: 'Reported comment' });
  await seed('conversations/alice_bob', { participants: ['alice', 'bob'] });
  await seed('conversations/alice_bob/messages/message-bob', { senderId: 'bob', text: 'Reported message' });
  await seed('liveStreams/live-bob', { hostUid: 'bob', status: 'live' });
  await seed('liveStreams/ended-live-bob', { hostUid: 'bob', status: 'ended' });
  await seed('stories/story-bob', {
    authorId: 'bob', audience: 'Public', expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  await seed('stories/private-story-bob', {
    authorId: 'bob', audience: 'Friends', expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  await seed('stories/expired-story-bob', {
    authorId: 'bob', audience: 'Public', expiresAt: new Date(Date.now() - 60 * 60 * 1000),
  });
  await seed('posts/private-post-bob', { authorId: 'bob', audience: 'Friends' });

  const accountReport = {
    reporterId: 'alice', targetUid: 'bob', contentType: 'account', contentId: 'bob',
    reason: 'harassment', details: '', status: 'open', createdAt: serverTimestamp(),
  };
  await assertSucceeds(submitReport(aliceDb, 'account-report', accountReport));
  await assertFails(setDoc(doc(aliceDb, 'reports/self-report'), {
    ...accountReport, targetUid: 'alice', contentId: 'alice',
  }));

  await assertSucceeds(submitReport(aliceDb, 'post-report', {
    ...accountReport, contentType: 'post', contentId: 'post-bob',
  }));
  await assertFails(setDoc(doc(aliceDb, 'reports/forged-post-report'), {
    ...accountReport, targetUid: 'alice', contentType: 'post', contentId: 'post-bob',
  }));

  await assertFails(setDoc(doc(aliceDb, 'reports/private-post-report'), {
    ...accountReport, contentType: 'post', contentId: 'private-post-bob',
  }));

  await assertSucceeds(submitReport(aliceDb, 'comment-report', {
    ...accountReport, contentType: 'comment', contentId: 'comment-bob', parentContentId: 'post-bob',
  }));
  await assertFails(setDoc(doc(aliceDb, 'reports/unbound-comment-report'), {
    ...accountReport, contentType: 'comment', contentId: 'comment-bob',
  }));

  await assertSucceeds(submitReport(aliceDb, 'message-report', {
    ...accountReport, contentType: 'message', contentId: 'message-bob', conversationId: 'alice_bob',
  }));
  await assertFails(setDoc(doc(aliceDb, 'reports/forged-message-report'), {
    ...accountReport, targetUid: 'alice', contentType: 'message',
    contentId: 'message-bob', conversationId: 'alice_bob',
  }));

  await assertSucceeds(submitReport(aliceDb, 'live-report', {
    ...accountReport, contentType: 'live_stream', contentId: 'live-bob',
  }));

  await assertFails(setDoc(doc(aliceDb, 'reports/ended-live-report'), {
    ...accountReport, contentType: 'live_stream', contentId: 'ended-live-bob',
  }));

  await assertSucceeds(submitReport(aliceDb, 'story-report', {
    ...accountReport, contentType: 'story', contentId: 'story-bob',
  }));
  await assertFails(setDoc(doc(aliceDb, 'reports/forged-story-report'), {
    ...accountReport, targetUid: 'alice', contentType: 'story', contentId: 'story-bob',
  }));

  await assertFails(setDoc(doc(aliceDb, 'reports/private-story-report'), {
    ...accountReport, contentType: 'story', contentId: 'private-story-bob',
  }));
  await assertFails(setDoc(doc(aliceDb, 'reports/expired-story-report'), {
    ...accountReport, contentType: 'story', contentId: 'expired-story-bob',
  }));

  await assertSucceeds(getDoc(doc(aliceDb, 'reports/report-1')));
  await assertFails(getDoc(doc(bobDb, 'reports/report-1')));
  await assertSucceeds(getDoc(doc(moderatorDb, 'reports/report-1')));

  // Reporters can query only their own reports; moderators can review the queue.
  await assertSucceeds(getDocs(query(
    collection(aliceDb, 'reports'),
    where('reporterId', '==', 'alice')
  )));
  await assertFails(getDocs(query(
    collection(bobDb, 'reports'),
    where('reporterId', '==', 'alice')
  )));
  await assertSucceeds(getDocs(query(collection(moderatorDb, 'reports'))));

  await assertFails(setDoc(doc(bobDb, 'reports/fake-report'), {
    reporterId: 'alice',
    targetUid: 'bob',
    contentType: 'account',
    contentId: 'bob',
    reason: 'spam',
    details: '',
    status: 'open',
    createdAt: serverTimestamp(),
  }));

  await assertFails(setDoc(doc(aliceDb, 'reports/report-1'), {
    reporterId: 'alice',
    targetUid: 'bob',
    contentType: 'account',
    contentId: 'bob',
    reason: 'harassment',
    details: 'Changed by reporter',
    status: 'resolved',
    createdAt: new Date(),
  }));

  // Moderator-only notes must never be written into reporter-readable report documents.
  await assertFails(updateDoc(doc(moderatorDb, 'reports/report-1'), {
    moderatorNote: 'This field must not store moderator-only content.',
  }));
  // A final decision cannot be saved without its matching audit entry.
  await assertFails(updateDoc(doc(moderatorDb, 'reports/report-1'), {
    status: 'resolved',
    resolvedAt: serverTimestamp(),
  }));

  const resolution = writeBatch(moderatorDb);
  resolution.update(doc(moderatorDb, 'reports/report-1'), {
    status: 'resolved',
    resolvedAt: serverTimestamp(),
    auditId: 'report-1-resolution',
  });
  resolution.set(doc(moderatorDb, 'moderationActions/report-1-resolution'), {
    targetUid: 'bob',
    reportId: 'report-1',
    moderatorUid: 'mod',
    action: 'report_resolved',
    reason: 'Report resolved: harassment',
    durationHours: null,
    createdAt: serverTimestamp(),
  });
  await assertSucceeds(resolution.commit());

  // Terminal decisions cannot be silently reversed or replaced.
  await assertFails(updateDoc(doc(moderatorDb, 'reports/report-1'), {
    status: 'dismissed',
    resolvedAt: serverTimestamp(),
  }));
});

test('private moderation case notes are moderator-only and append-only', async () => {
  await seed('reports/private-note-report', {
    reporterId: 'alice',
    targetUid: 'bob',
    contentType: 'account',
    contentId: 'bob',
    reason: 'spam',
    details: '',
    status: 'open',
    createdAt: new Date(),
  });
  const moderatorDb = testEnv.authenticatedContext('mod', { moderator: true }).firestore();
  const reporterDb = testEnv.authenticatedContext('alice').firestore();
  const reportedMemberDb = testEnv.authenticatedContext('bob').firestore();
  const noteRef = doc(moderatorDb, 'moderationCaseNotes/note-1');
  const note = {
    reportId: 'private-note-report',
    targetUid: 'bob',
    moderatorUid: 'mod',
    note: 'Checked the reported account history.',
    createdAt: serverTimestamp(),
  };

  await assertSucceeds(setDoc(noteRef, note));
  await assertSucceeds(getDoc(noteRef));
  await assertSucceeds(getDocs(query(collection(moderatorDb, 'moderationCaseNotes'), where('reportId', '==', 'private-note-report'))));
  await assertFails(getDoc(doc(reporterDb, 'moderationCaseNotes/note-1')));
  await assertFails(getDoc(doc(reportedMemberDb, 'moderationCaseNotes/note-1')));
  await assertFails(updateDoc(noteRef, { note: 'Changed note' }));
  await assertFails(deleteDoc(noteRef));
  await assertFails(setDoc(doc(moderatorDb, 'moderationCaseNotes/forged-moderator'), {
    ...note, moderatorUid: 'alice',
  }));
  await assertFails(setDoc(doc(moderatorDb, 'moderationCaseNotes/extra-field'), {
    ...note, internalFlag: true,
  }));
  await assertFails(setDoc(doc(reporterDb, 'moderationCaseNotes/fake-note'), note));
  await assertFails(setDoc(doc(moderatorDb, 'moderationCaseNotes/wrong-target'), {
    ...note, targetUid: 'alice',
  }));
});

test('new conversations obey the recipient message-audience setting', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();

  async function attemptNewConversation(otherUid, text, conversationId = [ 'alice', otherUid ].sort().join('_')) {
    const messageId = 'first-message';
    const batch = writeBatch(aliceDb);
    batch.set(doc(aliceDb, 'conversations', conversationId), {
      participants: ['alice', otherUid].sort(),
      createdBy: 'alice',
      lastMessage: text,
      lastSenderId: 'alice',
      lastMessageId: messageId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(aliceDb, 'conversations', conversationId, 'messages', messageId), {
      text,
      senderId: 'alice',
      senderName: 'Alice',
      createdAt: serverTimestamp(),
    });
    return batch.commit();
  }

  // The recipient can allow anyone to start a conversation.
  await seed('users/bob/settings/privacy', { whoCanMessage: 'Everyone' });
  await assertSucceeds(attemptNewConversation('bob', 'Hello Bob'));

  // A different recipient uses Friends: a stranger is denied.
  await seed('users/mallory/settings/privacy', { whoCanMessage: 'Friends' });
  await assertFails(attemptNewConversation('mallory', 'Hello Mallory'));

  // An accepted friendship on both user paths permits the new conversation.
  await seed('users/mallory/friends/alice', { uid: 'alice' });
  await seed('users/alice/friends/mallory', { uid: 'mallory' });
  await assertSucceeds(attemptNewConversation('mallory', 'Hello Mallory'));

  // Unsupported legacy audiences fail closed, even for an existing friend.
  for (const audience of ['No one', 'Friends of friends']) {
    await seed('users/bob/settings/privacy', { whoCanMessage: audience });
    await assertFails(attemptNewConversation(
      'bob',
      'This should be denied',
      `alice_bob-${audience.replaceAll(' ', '-')}`
    ));
  }
});

test('a first message and both inbox summaries can be created atomically', async () => {
  await seed('users/alice/friends/bob', { uid: 'bob' });
  await seed('users/bob/friends/alice', { uid: 'alice' });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const conversationId = 'alice_bob';
  const conversationRef = doc(aliceDb, 'conversations', conversationId);
  const batch = writeBatch(aliceDb);

  batch.set(conversationRef, {
    participants: ['alice', 'bob'],
    createdBy: 'alice',
    lastMessage: 'First hello',
    lastSenderId: 'alice',
    lastMessageId: 'first-message',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(aliceDb, 'conversations', conversationId, 'messages', 'first-message'), {
    text: 'First hello',
    senderId: 'alice',
    senderName: 'Alice',
    createdAt: serverTimestamp(),
  });

  for (const [ownerUid, otherUid] of [['alice', 'bob'], ['bob', 'alice']]) {
    batch.set(doc(aliceDb, 'users', ownerUid, 'inbox', conversationId), {
      conversationId,
      participants: ['alice', 'bob'],
      otherUid,
      lastMessage: 'First hello',
      lastSenderId: 'alice',
      lastMessageId: 'first-message',
      updatedAt: serverTimestamp(),
    });
  }

  await assertSucceeds(batch.commit());
  await assertSucceeds(getDocs(collection(aliceDb, 'users', 'alice', 'inbox')));
});


test('suspended members cannot create posts or update their profile, while expired suspensions regain access', async () => {
  await seed('users/alice/settings/privacy', { futurePosts: 'Friends' });
  await seed('users/alice', {
    accountStatus: 'suspended',
    suspensionUntil: new Date(Date.now() + 60 * 60 * 1000),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();

  await assertSucceeds(getDoc(doc(aliceDb, 'users/alice')));
  await assertFails(setDoc(doc(aliceDb, 'posts/suspended-post'), {
    authorId: 'alice',
    text: 'Should be blocked',
    createdAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(aliceDb, 'users/alice'), { bio: 'Still blocked' }));

  await seed('users/alice', {
    accountStatus: 'suspended',
    suspensionUntil: new Date(Date.now() - 60 * 1000),
  });
  await assertSucceeds(setDoc(doc(aliceDb, 'posts/after-expiry'), {
    authorId: 'alice',
    text: 'Access restored after expiry',
    audience: 'Friends',
    createdAt: serverTimestamp(),
  }));
});

test('only moderators can suspend accounts and create immutable moderation history', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const moderatorDb = testEnv.authenticatedContext('mod', { moderator: true }).firestore();
  const until = new Date(Date.now() + 24 * 60 * 60 * 1000);

  await assertFails(updateDoc(doc(aliceDb, 'users/bob'), {
    accountStatus: 'banned',
    suspensionUntil: null,
    moderationReason: 'Trying to ban another member',
    moderationUpdatedAt: serverTimestamp(),
  }));

  await assertFails(updateDoc(doc(moderatorDb, 'users/bob'), {
    accountStatus: 'banned',
    suspensionUntil: null,
    moderationReason: 'Direct moderator write without an action must fail.',
    moderationUpdatedAt: serverTimestamp(),
    moderationActionId: 'missing-audit-action',
  }));

  const batch = writeBatch(moderatorDb);
  batch.update(doc(moderatorDb, 'users/bob'), {
    accountStatus: 'suspended',
    suspensionUntil: until,
    moderationReason: 'Repeated spam',
    moderationUpdatedAt: serverTimestamp(),
  });
  batch.set(doc(moderatorDb, 'moderationAccounts/bob'), {
    uid: 'bob',
    accountStatus: 'suspended',
    suspensionUntil: until,
    reason: 'Repeated spam',
    moderationActionId: 'action-1',
    warningCount: 0,
    latestWarning: '',
    warningAt: null,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(moderatorDb, 'moderationActions/action-1'), {
    targetUid: 'bob',
    moderatorUid: 'mod',
    action: 'suspend',
    reason: 'Repeated spam',
    durationHours: 24,
    createdAt: serverTimestamp(),
  });
  await assertSucceeds(batch.commit());

  const bobDb = testEnv.authenticatedContext('bob').firestore();
  await assertFails(setDoc(doc(bobDb, 'posts/blocked-post'), {
    authorId: 'bob',
    text: 'Suspended member cannot post',
  }));
  await assertSucceeds(getDoc(doc(bobDb, 'moderationAccounts/bob')));
  await assertFails(updateDoc(doc(aliceDb, 'moderationActions/action-1'), {
    reason: 'Tampered',
  }));
});

test('suspended members can submit private appeals but active members cannot', async () => {
  await seed('users/alice', {
    accountStatus: 'suspended',
    suspensionUntil: new Date(Date.now() + 60 * 60 * 1000),
  });
  await seed('moderationAccounts/alice', {
    uid: 'alice',
    accountStatus: 'suspended',
    suspensionUntil: new Date(Date.now() + 60 * 60 * 1000),
    reason: 'Original restriction',
    moderationActionId: 'alice-current-restriction',
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  const appealRef = doc(aliceDb, 'moderationAppeals/appeal_alice-current-restriction');
  const appealData = {
    uid: 'alice',
    challengedActionId: 'alice-current-restriction',
    reason: 'I believe this suspension was applied in error.',
    status: 'open',
    moderatorNote: null,
    createdAt: serverTimestamp(),
  };
  await assertSucceeds(setDoc(appealRef, appealData));
  // A deterministic document ID plus create-only authorization prevents
  // multiple submissions for the same moderation decision.
  await assertFails(setDoc(appealRef, appealData));
  await assertFails(setDoc(doc(aliceDb, 'moderationAppeals/second-appeal-same-action'), appealData));
  await assertFails(setDoc(doc(aliceDb, 'moderationAppeals/forged-stale-action'), {
    uid: 'alice',
    challengedActionId: 'alice-older-restriction',
    reason: 'I want to appeal an older moderation decision.',
    status: 'open',
    moderatorNote: null,
    createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(bobDb, 'moderationAppeals/appeal-2'), {
    uid: 'bob',
    reason: 'I want to appeal even though my account is active.',
    status: 'open',
    moderatorNote: null,
    createdAt: serverTimestamp(),
  }));
});


test('live guest requests can only be created or approved while the broadcast is live', async () => {
  await seed('liveStreams/live-room', {
    hostUid: 'alice',
    hostName: 'Alice',
    title: 'Live room',
    status: 'live',
    createdAt: new Date(),
    lastHeartbeat: new Date(),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const requestRef = doc(bobDb, 'liveStreams/live-room/guestRequests/bob');

  await assertSucceeds(setDoc(requestRef, {
    uid: 'bob',
    displayName: 'Bob',
    status: 'pending',
    createdAt: serverTimestamp(),
  }));

  await seed('liveStreams/ended-room', {
    hostUid: 'alice',
    hostName: 'Alice',
    title: 'Ended room',
    status: 'ended',
    createdAt: new Date(),
    lastHeartbeat: new Date(),
  });
  await assertFails(setDoc(doc(bobDb, 'liveStreams/ended-room/guestRequests/bob'), {
    uid: 'bob',
    displayName: 'Bob',
    status: 'pending',
    createdAt: serverTimestamp(),
  }));

  await seed('liveStreams/live-room', {
    hostUid: 'alice',
    hostName: 'Alice',
    title: 'Live room',
    status: 'ended',
    createdAt: new Date(),
    lastHeartbeat: new Date(),
  });
  await assertFails(updateDoc(doc(aliceDb, 'liveStreams/live-room/guestRequests/bob'), {
    status: 'approved',
    respondedAt: serverTimestamp(),
  }));
});

test('blocked members cannot request or receive approval to join a live broadcast as guests', async () => {
  await seed('liveStreams/block-check-room', {
    hostUid: 'alice', hostName: 'Alice', title: 'Block check',
    status: 'live', createdAt: new Date(), lastHeartbeat: new Date(),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const guestRequest = doc(bobDb, 'liveStreams/block-check-room/guestRequests/bob');

  await seed('users/alice/blocked/bob', { uid: 'bob', createdAt: new Date() });
  await assertFails(setDoc(guestRequest, {
    uid: 'bob', displayName: 'Bob', status: 'pending', createdAt: serverTimestamp(),
  }));

  await seed('users/alice/blocked/bob', { uid: 'bob', createdAt: new Date() });
  await seed('liveStreams/block-check-room/guestRequests/bob', {
    uid: 'bob', displayName: 'Bob', status: 'pending', createdAt: new Date(),
  });
  await assertFails(updateDoc(doc(aliceDb, 'liveStreams/block-check-room/guestRequests/bob'), {
    status: 'approved', respondedAt: serverTimestamp(),
  }));

  await seed('users/alice/blocked/bob', { uid: 'bob', createdAt: new Date() });
  await assertFails(setDoc(doc(bobDb, 'liveStreams/block-check-room/guestRequests/bob-reverse'), {
    uid: 'bob', displayName: 'Bob', status: 'pending', createdAt: serverTimestamp(),
  }));
});

test('only the host can revoke an approved live guest while the broadcast is live', async () => {
  await seed('liveStreams/revocable-room', {
    hostUid: 'alice',
    hostName: 'Alice',
    title: 'Revocable room',
    status: 'live',
    createdAt: new Date(),
    lastHeartbeat: new Date(),
  });
  await seed('liveStreams/revocable-room/guestRequests/bob', {
    uid: 'bob',
    displayName: 'Bob',
    status: 'approved',
    createdAt: new Date(),
    respondedAt: new Date(),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  await assertSucceeds(updateDoc(doc(aliceDb, 'liveStreams/revocable-room/guestRequests/bob'), {
    status: 'revoked',
    respondedAt: serverTimestamp(),
  }));
  await seed('liveStreams/revocable-room/guestRequests/bob', {
    uid: 'bob',
    displayName: 'Bob',
    status: 'approved',
    createdAt: new Date(),
    respondedAt: new Date(),
  });
  await assertFails(updateDoc(doc(bobDb, 'liveStreams/revocable-room/guestRequests/bob'), {
    status: 'revoked',
    respondedAt: serverTimestamp(),
  }));
});

test('live guests can retry after rejection or revocation but cannot overwrite active approval', async () => {
  await seed('liveStreams/retry-room', {
    hostUid: 'alice',
    hostName: 'Alice',
    title: 'Retry room',
    status: 'live',
    createdAt: new Date(),
    lastHeartbeat: new Date(),
  });
  await seed('liveStreams/retry-room/guestRequests/bob', {
    uid: 'bob',
    displayName: 'Bob',
    status: 'rejected',
    createdAt: new Date(),
    respondedAt: new Date(),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const requestRef = doc(bobDb, 'liveStreams/retry-room/guestRequests/bob');
  const retry = () => setDoc(requestRef, {
    uid: 'bob',
    displayName: 'Bob',
    status: 'pending',
    createdAt: serverTimestamp(),
  });

  await assertSucceeds(retry());
  await assertSucceeds(updateDoc(doc(aliceDb, 'liveStreams/retry-room/guestRequests/bob'), {
    status: 'approved',
    respondedAt: serverTimestamp(),
  }));
  await assertFails(retry());

  await assertSucceeds(updateDoc(doc(aliceDb, 'liveStreams/retry-room/guestRequests/bob'), {
    status: 'revoked',
    respondedAt: serverTimestamp(),
  }));
  await assertSucceeds(retry());
});

test('active members can join live streams, comment while live, and only the host can end a broadcast', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  await assertSucceeds(setDoc(doc(aliceDb, 'liveStreams/live-alice'), {
    hostUid: 'alice',
    hostName: 'Alice',
    title: 'Community update',
    category: 'Talk',
    coverImageURL: 'https://res.cloudinary.com/r6henkj9/image/upload/faceboom/live-cover.jpg',
    status: 'live',
    createdAt: serverTimestamp(),
    lastHeartbeat: serverTimestamp(),
  }));

  await assertFails(setDoc(doc(aliceDb, 'liveStreams/invalid-cover-live'), {
    hostUid: 'alice', hostName: 'Alice', title: 'Invalid cover', category: 'Talk',
    coverImageURL: 'https://example.com/not-cloudinary.jpg', status: 'live',
    createdAt: serverTimestamp(), lastHeartbeat: serverTimestamp(),
  }));

  await assertSucceeds(getDoc(doc(bobDb, 'liveStreams/live-alice')));
  await assertSucceeds(getDocs(query(
    collection(bobDb, 'liveStreams'),
    where('status', '==', 'live')
  )));

  await assertFails(setDoc(doc(bobDb, 'liveStreams/live-alice/comments/direct-comment'), {
    senderId: 'bob', senderName: 'Bob', text: 'Direct writes must be blocked',
    createdAt: serverTimestamp(),
  }));
  const liveEventBatch = writeBatch(bobDb);
  liveEventBatch.set(doc(bobDb, 'liveStreams/live-alice/comments/comment-1'), {
    senderId: 'bob', senderName: 'Bob', text: 'Hello everyone!', createdAt: serverTimestamp(),
  });
  liveEventBatch.set(doc(bobDb, 'liveStreams/live-alice/liveRateLimits/bob'), {
    uid: 'bob', eventType: 'comment', eventId: 'comment-1', lastActionAt: serverTimestamp(),
  });
  await assertSucceeds(liveEventBatch.commit());

  await assertFails(setDoc(doc(bobDb, 'liveStreams/live-alice/comments/comment-without-limiter'), {
    senderId: 'bob', senderName: 'Bob', text: 'Missing limiter',
    createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(bobDb, 'liveStreams/live-alice/liveRateLimits/mallory'), {
    uid: 'mallory', eventType: 'comment', eventId: 'forged', lastActionAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(bobDb, 'liveStreams/live-alice/heartEvents/direct-heart'), {
    senderId: 'bob', senderName: 'Bob', createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(bobDb, 'liveStreams/live-alice/giftEvents/direct-gift'), {
    senderId: 'bob', senderName: 'Bob', giftId: 'rose', giftName: 'Rose',
    emoji: '🌹', kind: 'free', createdAt: serverTimestamp(),
  }));

  await seed('liveStreams/live-alice/liveRateLimits/bob', {
    uid: 'bob', eventType: 'comment', eventId: 'older-event',
    lastActionAt: new Date(Date.now() - 5000),
  });
  const heartBatch = writeBatch(bobDb);
  heartBatch.set(doc(bobDb, 'liveStreams/live-alice/heartEvents/heart-1'), {
    senderId: 'bob', senderName: 'Bob', createdAt: serverTimestamp(),
  });
  heartBatch.set(doc(bobDb, 'liveStreams/live-alice/liveRateLimits/bob'), {
    uid: 'bob', eventType: 'heart', eventId: 'heart-1', lastActionAt: serverTimestamp(),
  });
  await assertSucceeds(heartBatch.commit());

  await seed('liveStreams/live-alice/liveRateLimits/bob', {
    uid: 'bob', eventType: 'heart', eventId: 'older-heart',
    lastActionAt: new Date(Date.now() - 5000),
  });
  const giftBatch = writeBatch(bobDb);
  giftBatch.set(doc(bobDb, 'liveStreams/live-alice/giftEvents/gift-1'), {
    senderId: 'bob', senderName: 'Bob', giftId: 'rose', giftName: 'Rose',
    emoji: '🌹', kind: 'free', createdAt: serverTimestamp(),
  });
  giftBatch.set(doc(bobDb, 'liveStreams/live-alice/liveRateLimits/bob'), {
    uid: 'bob', eventType: 'gift', eventId: 'gift-1', lastActionAt: serverTimestamp(),
  });
  await assertSucceeds(giftBatch.commit());

  // A second event inside the 700 ms window must fail even when the
  // client submits a correctly paired event and limiter write.
  await seed('liveStreams/live-alice/liveRateLimits/bob', {
    uid: 'bob', eventType: 'gift', eventId: 'recent-gift',
    lastActionAt: new Date(Date.now() - 100),
  });
  const tooSoonBatch = writeBatch(bobDb);
  tooSoonBatch.set(doc(bobDb, 'liveStreams/live-alice/comments/too-soon-comment'), {
    senderId: 'bob', senderName: 'Bob', text: 'Too soon', createdAt: serverTimestamp(),
  });
  tooSoonBatch.set(doc(bobDb, 'liveStreams/live-alice/liveRateLimits/bob'), {
    uid: 'bob', eventType: 'comment', eventId: 'too-soon-comment', lastActionAt: serverTimestamp(),
  });
  await assertFails(tooSoonBatch.commit());

  await assertSucceeds(updateDoc(doc(aliceDb, 'liveStreams/live-alice'), {
    lastHeartbeat: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(bobDb, 'liveStreams/live-alice'), {
    lastHeartbeat: serverTimestamp(),
  }));

  await assertFails(updateDoc(doc(bobDb, 'liveStreams/live-alice'), {
    status: 'ended',
    endedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(bobDb, 'liveStreams/live-alice/comments/comment-1'), {
    text: 'Edited comment',
  }));

  await assertSucceeds(updateDoc(doc(aliceDb, 'liveStreams/live-alice'), {
    status: 'ended',
    endedAt: serverTimestamp(),
  }));
  await assertFails(getDoc(doc(bobDb, 'liveStreams/live-alice/comments/comment-1')));
});


test('blocked viewers cannot send Live comments, hearts, or free gifts', async () => {
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  await seed('liveStreams/live-alice', {
    hostUid: 'alice',
    hostName: 'Alice',
    title: 'Community update',
    status: 'live',
    createdAt: new Date(),
    lastHeartbeat: new Date(),
  });
  await seed('users/alice/blocked/bob', { uid: 'bob' });

  async function assertBlockedInteraction(eventType, collectionName, eventId, eventData) {
    await seed('liveStreams/live-alice/liveRateLimits/bob', {
      uid: 'bob',
      eventType,
      eventId: 'older-event',
      lastActionAt: new Date(Date.now() - 5000),
    });
    const batch = writeBatch(bobDb);
    batch.set(doc(bobDb, 'liveStreams/live-alice', collectionName, eventId), eventData);
    batch.set(doc(bobDb, 'liveStreams/live-alice/liveRateLimits/bob'), {
      uid: 'bob',
      eventType,
      eventId,
      lastActionAt: serverTimestamp(),
    });
    await assertFails(batch.commit());
  }

  await assertBlockedInteraction('comment', 'comments', 'blocked-comment', {
    senderId: 'bob',
    senderName: 'Bob',
    text: 'This should be blocked',
    createdAt: serverTimestamp(),
  });
  await assertBlockedInteraction('heart', 'heartEvents', 'blocked-heart', {
    senderId: 'bob',
    senderName: 'Bob',
    createdAt: serverTimestamp(),
  });
  await assertBlockedInteraction('gift', 'giftEvents', 'blocked-gift', {
    senderId: 'bob',
    senderName: 'Bob',
    giftId: 'rose',
    giftName: 'Rose',
    emoji: '🌹',
    kind: 'free',
    createdAt: serverTimestamp(),
  });

  await seed('liveStreams/live-alice/polls/poll-1', {
    hostUid: 'alice',
    question: 'Which topic next?',
    options: ['Music', 'Gaming'],
    status: 'open',
    createdAt: new Date(),
  });
  await seed('liveStreams/live-alice/polls/poll-1/votes/alice', {
    uid: 'alice', option: 'Music', createdAt: new Date(),
  });
  await seed('liveStreams/live-alice/questions/alice-question', {
    senderUid: 'alice', senderName: 'Alice', text: 'Welcome', status: 'open',
    pinned: false, createdAt: new Date(),
  });
  await assertFails(setDoc(doc(bobDb, 'liveStreams/live-alice/polls/poll-1/votes/bob'), {
    uid: 'bob',
    option: 'Music',
    createdAt: serverTimestamp(),
  }));

  // A blocked viewer cannot read the host's Live interaction feeds or poll/Q&A data.
  for (const path of [
    'comments/blocked-comment',
    'heartEvents/blocked-heart',
    'giftEvents/blocked-gift',
    'polls/poll-1',
    'polls/poll-1/votes/alice',
    'questions/alice-question',
  ]) {
    await assertFails(getDoc(doc(bobDb, 'liveStreams/live-alice', path)));
  }
});

test('story audience is enforced for direct reads and scoped queries', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const malloryDb = testEnv.authenticatedContext('mallory').firestore();
  await seed('users/alice/settings/privacy', { storyAudience: 'Friends' });
  await seed('users/alice/friends/bob', { uid: 'bob' });
  await seed('users/bob/friends/alice', { uid: 'alice' });

  const storyRef = doc(aliceDb, 'stories/story-alice');
  await assertSucceeds(setDoc(storyRef, {
    authorId: 'alice',
    authorName: 'Alice',
    authorUsername: 'alice',
    authorPhotoURL: '',
    mediaUrl: 'https://res.cloudinary.com/example/image/upload/story.jpg',
    mediaType: 'image',
    caption: 'A day in my life',
    audience: 'Friends',
    createdAt: serverTimestamp(),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  }));

  await assertSucceeds(getDoc(doc(bobDb, 'stories/story-alice')));
  await assertSucceeds(getDocs(query(
    collection(bobDb, 'stories'),
    where('authorId', '==', 'alice'),
    where('audience', '==', 'Friends'),
    where('expiresAt', '>', new Date(Date.now() + 60 * 1000))
  )));

  // Story tray batches confirmed friend IDs while keeping each audience query scoped.
  await seed('users/carol/settings/privacy', { storyAudience: 'Friends' });
  await seed('users/carol/friends/bob', { uid: 'bob' });
  await seed('users/bob/friends/carol', { uid: 'carol' });
  await seed('stories/story-carol', {
    authorId: 'carol', audience: 'Friends',
    createdAt: new Date(), expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  const batchedStoryQuery = await assertSucceeds(getDocs(query(
    collection(bobDb, 'stories'),
    where('authorId', 'in', ['alice', 'carol']),
    where('audience', '==', 'Friends'),
    where('expiresAt', '>', new Date(Date.now() + 60 * 1000)),
    orderBy('createdAt', 'desc')
  )));
  assert.equal(batchedStoryQuery.size, 2);

  await assertFails(getDoc(doc(malloryDb, 'stories/story-alice')));
  await assertFails(getDocs(query(
    collection(malloryDb, 'stories'),
    where('authorId', '==', 'alice'),
    where('audience', '==', 'Friends'),
    where('expiresAt', '>', new Date(Date.now() + 60 * 1000))
  )));
  await assertFails(deleteDoc(doc(bobDb, 'stories/story-alice')));
  await assertSucceeds(deleteDoc(storyRef));

  await seed('users/alice/settings/privacy', { storyAudience: 'Public' });
  await assertSucceeds(setDoc(doc(aliceDb, 'stories/public-story'), {
    authorId: 'alice',
    authorName: 'Alice',
    authorUsername: 'alice',
    authorPhotoURL: '',
    mediaUrl: 'https://res.cloudinary.com/example/image/upload/story.jpg',
    mediaType: 'image',
    caption: '',
    audience: 'Public',
    createdAt: serverTimestamp(),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  }));
  await assertSucceeds(getDoc(doc(malloryDb, 'stories/public-story')));
  await assertSucceeds(getDocs(query(
    collection(malloryDb, 'stories'),
    where('authorId', '==', 'alice'),
    where('audience', '==', 'Public'),
    where('expiresAt', '>', new Date(Date.now() + 60 * 1000))
  )));

  await seed('users/alice/settings/privacy', { storyAudience: 'Only me' });
  await assertSucceeds(setDoc(doc(aliceDb, 'stories/private-story'), {
    authorId: 'alice',
    authorName: 'Alice',
    authorUsername: 'alice',
    authorPhotoURL: '',
    mediaUrl: 'https://res.cloudinary.com/example/image/upload/story.jpg',
    mediaType: 'image',
    caption: '',
    audience: 'Only me',
    createdAt: serverTimestamp(),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  }));
  await assertFails(getDoc(doc(bobDb, 'stories/private-story')));
});

test('public Story tray queries can load public stories while blocked authors remain filtered by the client', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  await seed('stories/public-story-alice', {
    authorId: 'alice',
    audience: 'Public',
    mediaUrl: 'https://res.cloudinary.com/example/image/upload/story.jpg',
    mediaType: 'image',
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  // The author has blocked the viewer. Public collection queries still work
  // like the Home feed, while direct document reads remain block-protected.
  await seed('users/alice/blocked/bob', { uid: 'bob' });

  const publicStories = await assertSucceeds(getDocs(query(
    collection(bobDb, 'stories'),
    where('audience', '==', 'Public'),
    where('expiresAt', '>', new Date(Date.now() + 60 * 1000)),
    orderBy('expiresAt', 'desc')
  )));
  assert.equal(publicStories.size, 1);
  await assertFails(getDoc(doc(bobDb, 'stories/public-story-alice')));
});

test('story creation rejects oversized media and profile image URLs', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  await seed('users/alice/settings/privacy', { storyAudience: 'Public' });
  const base = {
    authorId: 'alice',
    authorName: 'Alice',
    authorUsername: 'alice',
    authorPhotoURL: '',
    mediaUrl: 'https://res.cloudinary.com/example/image/upload/story.jpg',
    mediaType: 'image',
    caption: '',
    audience: 'Public',
    createdAt: serverTimestamp(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  };

  await assertFails(setDoc(doc(aliceDb, 'stories/oversized-media-url'), {
    ...base,
    mediaUrl: 'https://example.com/' + 'x'.repeat(2050),
  }));
  await assertFails(setDoc(doc(aliceDb, 'stories/oversized-author-photo'), {
    ...base,
    authorPhotoURL: 'x'.repeat(2049),
  }));
  await assertSucceeds(setDoc(doc(aliceDb, 'stories/valid-url-lengths'), base));
});

test('story creation cannot override the saved story audience', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  await seed('users/alice/settings/privacy', { storyAudience: 'Only me' });
  await assertFails(setDoc(doc(aliceDb, 'stories/forged-public-story'), {
    authorId: 'alice',
    authorName: 'Alice',
    authorUsername: 'alice',
    authorPhotoURL: '',
    mediaUrl: 'https://res.cloudinary.com/example/image/upload/story.jpg',
    mediaType: 'image',
    caption: '',
    audience: 'Public',
    createdAt: serverTimestamp(),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  }));
});

test('a member cannot directly read a story from someone who blocked them', async () => {
  await seed('stories/story-bob', {
    authorId: 'bob',
    authorName: 'Bob',
    authorUsername: 'bob',
    authorPhotoURL: '',
    mediaUrl: 'https://res.cloudinary.com/example/image/upload/story.jpg',
    mediaType: 'image',
    caption: '',
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });
  await seed('users/bob/blocked/alice', { uid: 'alice' });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  await assertFails(getDoc(doc(aliceDb, 'stories/story-bob')));
});

test('message read receipts can only be recorded by the recipient when enabled', async () => {
  await seed('conversations/alice_bob', {
    participants: ['alice', 'bob'],
    createdBy: 'alice',
    lastMessage: 'Hello',
    lastSenderId: 'alice',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await seed('conversations/alice_bob/messages/message-1', {
    text: 'Hello', senderId: 'alice', senderName: 'Alice',
    createdAt: new Date(), readAt: null,
  });
  await seed('users/bob/settings/privacy', { readReceipts: true });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const messageRefForAlice = doc(aliceDb, 'conversations/alice_bob/messages/message-1');
  const messageRefForBob = doc(bobDb, 'conversations/alice_bob/messages/message-1');

  await assertFails(updateDoc(messageRefForAlice, { readAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(messageRefForBob, { readAt: serverTimestamp() }));
  await seed('conversations/alice_bob/messages/message-2', {
    text: 'Another message', senderId: 'alice', senderName: 'Alice',
    createdAt: new Date(), readAt: null,
  });
  await seed('users/bob/settings/privacy', { readReceipts: false });
  await assertFails(updateDoc(doc(bobDb, 'conversations/alice_bob/messages/message-2'), {
    readAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(messageRefForBob, { text: 'Changed message text' }));
});

test('story view receipts are recorded by eligible viewers and readable only by the story owner', async () => {
  await seed('stories/viewed-story', {
    authorId: 'alice', authorName: 'Alice', authorUsername: 'alice',
    authorPhotoURL: '', mediaUrl: 'https://res.cloudinary.com/example/image/upload/story.jpg',
    mediaType: 'image', caption: '', audience: 'Friends',
    createdAt: new Date(), expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });
  await seed('users/alice/friends/bob', { uid: 'bob' });
  await seed('users/bob/friends/alice', { uid: 'alice' });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const malloryDb = testEnv.authenticatedContext('mallory').firestore();
  const bobView = doc(bobDb, 'stories/viewed-story/views/bob');

  await assertSucceeds(setDoc(bobView, {
    userId: 'bob', userName: 'Bob', username: 'bob',
    photoURL: '', viewedAt: serverTimestamp(),
  }));
  await assertSucceeds(updateDoc(bobView, { viewedAt: serverTimestamp() }));
  await assertSucceeds(getDoc(doc(aliceDb, 'stories/viewed-story/views/bob')));
  await assertSucceeds(getDocs(collection(aliceDb, 'stories/viewed-story/views')));
  await assertFails(getDoc(doc(bobDb, 'stories/viewed-story/views/bob')));
  await assertFails(getDocs(collection(bobDb, 'stories/viewed-story/views')));
  await assertFails(setDoc(doc(malloryDb, 'stories/viewed-story/views/mallory'), {
    userId: 'mallory', userName: 'Mallory', username: 'mallory',
    photoURL: '', viewedAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(aliceDb, 'stories/viewed-story/views/alice'), {
    userId: 'alice', userName: 'Alice', username: 'alice',
    photoURL: '', viewedAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(bobDb, 'stories/viewed-story/views/bob'), {
    userId: 'bob', userName: 'Bob', username: 'bob',
    photoURL: '', viewedAt: serverTimestamp(), injected: true,
  }));

  await seed('stories/expired-view-story', {
    authorId: 'alice', audience: 'Public',
    expiresAt: new Date(Date.now() - 60 * 60 * 1000),
  });
  await assertFails(setDoc(doc(malloryDb, 'stories/expired-view-story/views/mallory'), {
    userId: 'mallory', userName: 'Mallory', username: 'mallory',
    photoURL: '', viewedAt: serverTimestamp(),
  }));
});

test('story reactions are limited to active viewers of an unexpired story and one reaction per member', async () => {
  await seed('stories/story-alice', {
    authorId: 'alice',
    authorName: 'Alice',
    authorUsername: 'alice',
    authorPhotoURL: '',
    mediaUrl: 'https://res.cloudinary.com/example/image/upload/story.jpg',
    mediaType: 'image',
    caption: '',
    audience: 'Friends',
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });
  await seed('users/alice/friends/bob', { uid: 'bob' });
  await seed('users/bob/friends/alice', { uid: 'alice' });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const malloryDb = testEnv.authenticatedContext('mallory').firestore();
  const bobReaction = doc(bobDb, 'stories/story-alice/reactions/bob');

  await assertSucceeds(setDoc(bobReaction, {
    userId: 'bob',
    emoji: '❤️',
    createdAt: serverTimestamp(),
  }));
  await assertSucceeds(getDoc(bobReaction));
  await assertSucceeds(setDoc(bobReaction, {
    userId: 'bob',
    emoji: '👍',
    createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(malloryDb, 'stories/story-alice/reactions/mallory'), {
    userId: 'mallory',
    emoji: '😂',
    createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(aliceDb, 'stories/story-alice/reactions/alice'), {
    userId: 'alice',
    emoji: '👍',
    createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(bobDb, 'stories/story-alice/reactions/bob'), {
    userId: 'mallory',
    emoji: '🔥',
    createdAt: serverTimestamp(),
  }));
  await assertSucceeds(deleteDoc(bobReaction));

  await seed('stories/expired-story', {
    authorId: 'alice',
    authorName: 'Alice',
    authorUsername: 'alice',
    authorPhotoURL: '',
    mediaUrl: 'https://res.cloudinary.com/example/image/upload/story.jpg',
    mediaType: 'image',
    caption: '',
    audience: 'Public',
    createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000),
    expiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
  });
  await assertFails(setDoc(doc(malloryDb, 'stories/expired-story/reactions/mallory'), {
    userId: 'mallory',
    emoji: '❤️',
    createdAt: serverTimestamp(),
  }));
});


test('story reaction notifications are created atomically and respect recipient preferences', async () => {
  await seed('stories/story-alice', {
    authorId: 'alice',
    authorName: 'Alice',
    authorUsername: 'alice',
    authorPhotoURL: '',
    mediaUrl: 'https://res.cloudinary.com/example/image/upload/story.jpg',
    mediaType: 'image',
    caption: '',
    audience: 'Public',
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const batch = writeBatch(bobDb);
  batch.set(doc(bobDb, 'stories/story-alice/reactions/bob'), {
    userId: 'bob', emoji: '❤️', createdAt: serverTimestamp(),
  });
  batch.set(doc(bobDb, 'users/alice/notifications/story-reaction-1'), {
    type: 'story_reaction', actorUid: 'bob', recipientUid: 'alice',
    actorName: 'Bob', actorUsername: 'bob', storyId: 'story-alice',
    createdAt: serverTimestamp(), readAt: null,
  });
  await assertSucceeds(batch.commit());

  await assertFails(setDoc(doc(bobDb, 'users/alice/notifications/forged-story-reaction'), {
    type: 'story_reaction', actorUid: 'bob', recipientUid: 'alice',
    actorName: 'Bob', actorUsername: 'bob', storyId: 'missing-story',
    createdAt: serverTimestamp(), readAt: null,
  }));

  await seed('users/alice/settings/privacy', { notifyStories: false });
  const suppressedBatch = writeBatch(bobDb);
  suppressedBatch.set(doc(bobDb, 'stories/story-alice/reactions/bob'), {
    userId: 'bob', emoji: '😂', createdAt: serverTimestamp(),
  });
  suppressedBatch.set(doc(bobDb, 'users/alice/notifications/story-reaction-2'), {
    type: 'story_reaction', actorUid: 'bob', recipientUid: 'alice',
    actorName: 'Bob', actorUsername: 'bob', storyId: 'story-alice',
    createdAt: serverTimestamp(), readAt: null,
  });
  await assertFails(suppressedBatch.commit());

  await assertFails(setDoc(doc(bobDb, 'users/mallory/notifications/fake-story-reaction'), {
    type: 'story_reaction', actorUid: 'bob', recipientUid: 'mallory',
    actorName: 'Bob', actorUsername: 'bob', storyId: 'story-alice',
    createdAt: serverTimestamp(), readAt: null,
  }));
});


test('Friends of friends currently means confirmed friends for profile details, posts, and Stories', async () => {
  await seed('users/alice/settings/privacy', {
    profileDetails: 'Friends of friends',
    futurePosts: 'Friends of friends',
    storyAudience: 'Friends of friends',
  });
  await seed('users/alice/friends/bob', { uid: 'bob' });
  await seed('users/bob/friends/alice', { uid: 'alice' });
  await seed('profileDetails/alice', {
    country: 'Nigeria', bio: 'Visible to confirmed friends', audience: 'Friends of friends',
    updatedAt: new Date(),
  });
  await seed('posts/foaf-post', {
    authorId: 'alice', text: 'Friends-of-friends audience', audience: 'Friends of friends',
    createdAt: new Date(),
  });
  await seed('stories/foaf-story', {
    authorId: 'alice', authorName: 'Alice', authorUsername: 'alice',
    authorPhotoURL: '', mediaUrl: 'https://res.cloudinary.com/example/image/upload/story.jpg',
    mediaType: 'image', caption: '', audience: 'Friends of friends',
    createdAt: new Date(), expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const malloryDb = testEnv.authenticatedContext('mallory').firestore();

  await assertSucceeds(getDoc(doc(bobDb, 'profileDetails/alice')));
  await assertSucceeds(getDoc(doc(bobDb, 'posts/foaf-post')));
  await assertSucceeds(getDoc(doc(bobDb, 'stories/foaf-story')));
  await assertFails(getDoc(doc(malloryDb, 'profileDetails/alice')));
  await assertFails(getDoc(doc(malloryDb, 'posts/foaf-post')));
  await assertFails(getDoc(doc(malloryDb, 'stories/foaf-story')));
  await assertSucceeds(getDoc(doc(aliceDb, 'profileDetails/alice')));
});


test('moderator starting an appeal review is recorded in immutable moderation history', async () => {
  await seed('moderationAppeals/appeal-review-start', {
    uid: 'bob',
    reason: 'I believe the account restriction was applied in error.',
    status: 'open',
    createdAt: new Date(),
  });
  const moderatorDb = testEnv.authenticatedContext('mod', { moderator: true }).firestore();
  const appealRef = doc(moderatorDb, 'moderationAppeals/appeal-review-start');
  await assertFails(updateDoc(appealRef, {
    status: 'reviewing',
    reviewedAt: serverTimestamp(),
  }));

  const batch = writeBatch(moderatorDb);
  batch.update(appealRef, {
    status: 'reviewing',
    reviewedAt: serverTimestamp(),
  });
  batch.set(doc(moderatorDb, 'moderationActions/appeal_appeal-review-start_reviewing'), {
    targetUid: 'bob',
    appealId: 'appeal-review-start',
    moderatorUid: 'mod',
    action: 'appeal_review_started',
    reason: 'Appeal moved into moderator review.',
    durationHours: null,
    createdAt: serverTimestamp(),
  });
  await assertSucceeds(batch.commit());

  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const historyRef = doc(bobDb, 'moderationActions/appeal_appeal-review-start_reviewing');
  await assertSucceeds(getDoc(historyRef));
  await assertFails(updateDoc(doc(moderatorDb, 'moderationActions/appeal_appeal-review-start_reviewing'), {
    reason: 'Tampered appeal history',
  }));
  await assertFails(deleteDoc(doc(moderatorDb, 'moderationActions/appeal_appeal-review-start_reviewing')));
  await assertFails(updateDoc(appealRef, {
    status: 'reviewing',
    reviewedAt: serverTimestamp(),
  }));
});

test('moderator rejection of an appeal is recorded in immutable moderation history', async () => {
  await seed('moderationAppeals/appeal-rejected', {
    uid: 'bob',
    reason: 'I believe the account restriction was applied in error.',
    status: 'open',
    createdAt: new Date(),
  });
  const moderatorDb = testEnv.authenticatedContext('mod', { moderator: true }).firestore();
  const rejectedRef = doc(moderatorDb, 'moderationAppeals/appeal-rejected');
  await assertFails(updateDoc(rejectedRef, {
    status: 'rejected',
    reviewedAt: serverTimestamp(),
  }));

  const batch = writeBatch(moderatorDb);
  batch.update(rejectedRef, {
    status: 'rejected',
    reviewedAt: serverTimestamp(),
  });
  batch.set(doc(moderatorDb, 'moderationActions/appeal_appeal-rejected_rejected'), {
    targetUid: 'bob',
    appealId: 'appeal-rejected',
    moderatorUid: 'mod',
    action: 'appeal_rejected',
    reason: 'Appeal rejected; original moderation decision remains in effect.',
    durationHours: null,
    createdAt: serverTimestamp(),
  });
  await assertSucceeds(batch.commit());

  const bobDb = testEnv.authenticatedContext('bob').firestore();
  await assertSucceeds(getDoc(doc(bobDb, 'moderationActions/appeal_appeal-rejected_rejected')));
  await assertFails(updateDoc(doc(moderatorDb, 'moderationActions/appeal_appeal-rejected_rejected'), {
    reason: 'Tampered history',
  }));
  await assertFails(updateDoc(rejectedRef, {
    status: 'accepted',
    reviewedAt: serverTimestamp(),
  }));

  await seed('moderationAppeals/appeal-accepted', {
    uid: 'carol',
    challengedActionId: 'carol-original-restriction',
    reason: 'I have provided evidence for review.',
    status: 'reviewing',
    createdAt: new Date(),
  });
  const acceptedActionId = 'appeal_appeal-accepted_accepted';
  await seed('users/carol', {
    accountStatus: 'suspended',
    suspensionUntil: new Date(Date.now() + 60 * 60 * 1000),
    moderationReason: 'Original restriction',
  });
  await seed('moderationAccounts/carol', {
    uid: 'carol',
    accountStatus: 'suspended',
    suspensionUntil: new Date(Date.now() + 60 * 60 * 1000),
    reason: 'Original restriction',
    moderationActionId: 'carol-original-restriction',
    warningCount: 0,
    latestWarning: '',
    warningAt: null,
  });
  const acceptedBatch = writeBatch(moderatorDb);
  acceptedBatch.update(doc(moderatorDb, 'moderationAppeals/appeal-accepted'), {
    status: 'accepted',
    reviewedAt: serverTimestamp(),
  });
  acceptedBatch.update(doc(moderatorDb, 'users/carol'), {
    accountStatus: 'active',
    suspensionUntil: null,
    moderationReason: 'Appeal accepted',
    moderationUpdatedAt: serverTimestamp(),
  });
  acceptedBatch.set(doc(moderatorDb, 'moderationAccounts/carol'), {
    uid: 'carol',
    accountStatus: 'active',
    suspensionUntil: null,
    reason: 'Appeal accepted',
    moderationActionId: acceptedActionId,
    warningCount: 0,
    latestWarning: '',
    warningAt: null,
    updatedAt: serverTimestamp(),
  });
  acceptedBatch.set(doc(moderatorDb, 'moderationActions/appeal_appeal-accepted_accepted'), {
    targetUid: 'carol',
    appealId: 'appeal-accepted',
    moderatorUid: 'mod',
    action: 'reinstate',
    reason: 'Appeal accepted',
    durationHours: null,
    createdAt: serverTimestamp(),
  });
  await assertSucceeds(acceptedBatch.commit());

  // A later moderation action supersedes the decision challenged by an old appeal.
  await seed('users/dana', {
    accountStatus: 'suspended',
    suspensionUntil: new Date(Date.now() + 60 * 60 * 1000),
    moderationReason: 'Newer restriction',
  });
  await seed('moderationAccounts/dana', {
    uid: 'dana',
    accountStatus: 'suspended',
    suspensionUntil: new Date(Date.now() + 60 * 60 * 1000),
    reason: 'Newer restriction',
    moderationActionId: 'dana-newer-restriction',
    warningCount: 0,
    latestWarning: '',
    warningAt: null,
  });
  await seed('moderationAppeals/dana-stale-appeal', {
    uid: 'dana',
    challengedActionId: 'dana-older-restriction',
    reason: 'I am appealing an earlier restriction decision.',
    status: 'reviewing',
    createdAt: new Date(),
  });
  const staleBatch = writeBatch(moderatorDb);
  staleBatch.update(doc(moderatorDb, 'moderationAppeals/dana-stale-appeal'), {
    status: 'accepted',
    reviewedAt: serverTimestamp(),
  });
  staleBatch.update(doc(moderatorDb, 'users/dana'), {
    accountStatus: 'active',
    suspensionUntil: null,
    moderationReason: 'Appeal accepted',
    moderationUpdatedAt: serverTimestamp(),
  });
  staleBatch.set(doc(moderatorDb, 'moderationAccounts/dana'), {
    uid: 'dana',
    accountStatus: 'active',
    suspensionUntil: null,
    reason: 'Appeal accepted',
    moderationActionId: 'appeal_dana-stale-appeal_accepted',
    warningCount: 0,
    latestWarning: '',
    warningAt: null,
    updatedAt: serverTimestamp(),
  });
  staleBatch.set(doc(moderatorDb, 'moderationActions/appeal_dana-stale-appeal_accepted'), {
    targetUid: 'dana',
    appealId: 'dana-stale-appeal',
    moderatorUid: 'mod',
    action: 'reinstate',
    reason: 'Appeal accepted',
    durationHours: null,
    createdAt: serverTimestamp(),
  });
  await assertFails(staleBatch.commit());
});


test('moderator report resolution and dismissal are recorded in immutable moderation history', async () => {
  await seed('reports/another-report-for-bob-resolution', {
    reporterId: 'alice',
    targetUid: 'bob',
    contentType: 'account',
    contentId: 'bob',
    reason: 'other',
    details: 'A separate report',
    status: 'open',
    createdAt: new Date(),
  });
  await seed('reports/report-to-resolve', {
    reporterId: 'alice',
    targetUid: 'bob',
    contentType: 'account',
    contentId: 'bob',
    reason: 'spam',
    details: 'Repeated unwanted messages',
    status: 'open',
    createdAt: new Date(),
  });
  const moderatorDb = testEnv.authenticatedContext('mod', { moderator: true }).firestore();

  const mismatchedResolution = writeBatch(moderatorDb);
  mismatchedResolution.update(doc(moderatorDb, 'reports/report-to-resolve'), {
    status: 'resolved',
    resolvedAt: serverTimestamp(),
    auditId: 'mismatched-report-resolution',
  });
  mismatchedResolution.set(doc(moderatorDb, 'moderationActions/mismatched-report-resolution'), {
    targetUid: 'bob',
    reportId: 'another-report-for-bob-resolution',
    moderatorUid: 'mod',
    action: 'report_resolved',
    reason: 'This resolution audit belongs to another report.',
    durationHours: null,
    createdAt: serverTimestamp(),
  });
  await assertFails(mismatchedResolution.commit());

  const batch = writeBatch(moderatorDb);
  batch.update(doc(moderatorDb, 'reports/report-to-resolve'), {
    status: 'resolved',
    resolvedAt: serverTimestamp(),
    auditId: 'report-to-resolve-resolution',
  });
  batch.set(doc(moderatorDb, 'moderationActions/report-to-resolve-resolution'), {
    targetUid: 'bob',
    reportId: 'report-to-resolve',
    moderatorUid: 'mod',
    action: 'report_resolved',
    reason: 'Report resolved: spam',
    durationHours: null,
    createdAt: serverTimestamp(),
  });
  await assertSucceeds(batch.commit());

  const bobDb = testEnv.authenticatedContext('bob').firestore();
  await assertSucceeds(getDoc(doc(bobDb, 'moderationActions/report-to-resolve-resolution')));
  await assertFails(updateDoc(doc(moderatorDb, 'moderationActions/report-to-resolve-resolution'), {
    reason: 'Tampered report history',
  }));

  const mismatchedReopen = writeBatch(moderatorDb);
  mismatchedReopen.update(doc(moderatorDb, 'reports/report-to-resolve'), {
    status: 'open',
    resolvedAt: null,
    auditId: 'mismatched-report-reopen',
  });
  mismatchedReopen.set(doc(moderatorDb, 'moderationActions/mismatched-report-reopen'), {
    targetUid: 'bob',
    reportId: 'another-report-for-bob-resolution',
    moderatorUid: 'mod',
    action: 'report_reopened',
    reason: 'This reopen audit belongs to another report.',
    durationHours: null,
    createdAt: serverTimestamp(),
  });
  await assertFails(mismatchedReopen.commit());

  await seed('reports/report-to-dismiss', {
    reporterId: 'alice',
    targetUid: 'bob',
    contentType: 'account',
    contentId: 'bob',
    reason: 'other',
    details: 'No violation found',
    status: 'open',
    createdAt: new Date(),
  });
  const dismissBatch = writeBatch(moderatorDb);
  dismissBatch.update(doc(moderatorDb, 'reports/report-to-dismiss'), {
    status: 'dismissed',
    resolvedAt: serverTimestamp(),
    auditId: 'report-to-dismiss-dismissal',
  });
  dismissBatch.set(doc(moderatorDb, 'moderationActions/report-to-dismiss-dismissal'), {
    targetUid: 'bob',
    reportId: 'report-to-dismiss',
    moderatorUid: 'mod',
    action: 'report_dismissed',
    reason: 'Report dismissed: other',
    durationHours: null,
    createdAt: serverTimestamp(),
  });
  await assertSucceeds(dismissBatch.commit());
});


test('moderator starting a report review is recorded in immutable moderation history', async () => {
  await seed('reports/another-report-for-bob', {
    reporterId: 'alice',
    targetUid: 'bob',
    contentType: 'account',
    contentId: 'bob',
    reason: 'other',
    details: 'A separate case',
    status: 'open',
    createdAt: new Date(),
  });
  await seed('reports/report-to-review', {
    reporterId: 'alice',
    targetUid: 'bob',
    contentType: 'account',
    contentId: 'bob',
    reason: 'spam',
    details: 'Repeated unwanted messages',
    status: 'open',
    createdAt: new Date(),
  });

  const moderatorDb = testEnv.authenticatedContext('mod', { moderator: true }).firestore();
  const reportRef = doc(moderatorDb, 'reports/report-to-review');

  await assertFails(updateDoc(reportRef, { status: 'reviewing' }));

  const mismatchedBatch = writeBatch(moderatorDb);
  mismatchedBatch.update(reportRef, {
    status: 'reviewing',
    auditId: 'mismatched-report-review-started',
  });
  mismatchedBatch.set(doc(moderatorDb, 'moderationActions/mismatched-report-review-started'), {
    targetUid: 'bob',
    reportId: 'another-report-for-bob',
    moderatorUid: 'mod',
    action: 'report_review_started',
    reason: 'This audit entry belongs to a different report.',
    durationHours: null,
    createdAt: serverTimestamp(),
  });
  await assertFails(mismatchedBatch.commit());

  const batch = writeBatch(moderatorDb);
  batch.update(reportRef, {
    status: 'reviewing',
    auditId: 'report-to-review-started',
  });
  batch.set(doc(moderatorDb, 'moderationActions/report-to-review-started'), {
    targetUid: 'bob',
    reportId: 'report-to-review',
    moderatorUid: 'mod',
    action: 'report_review_started',
    reason: 'Report review started: spam',
    durationHours: null,
    createdAt: serverTimestamp(),
  });
  await assertSucceeds(batch.commit());

  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const historyRef = doc(bobDb, 'moderationActions/report-to-review-started');
  await assertSucceeds(getDoc(historyRef));
  await assertFails(updateDoc(doc(moderatorDb, 'moderationActions/report-to-review-started'), {
    reason: 'Tampered review history',
  }));
  await assertFails(deleteDoc(doc(moderatorDb, 'moderationActions/report-to-review-started')));

  await assertFails(updateDoc(reportRef, {
    status: 'resolved',
    resolvedAt: serverTimestamp(),
  }));
});

test('post authors can edit only post text while other members and protected fields remain blocked', async () => {
  await seed('posts/editable-post', {
    authorId: 'alice',
    authorName: 'Alice',
    authorUsername: 'alice',
    authorPhotoURL: '',
    text: 'Original post text',
    audience: 'Public',
    createdAt: new Date(),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const postRef = doc(aliceDb, 'posts/editable-post');

  await assertFails(updateDoc(doc(bobDb, 'posts/editable-post'), {
    text: 'Changed by another member',
    editedAt: serverTimestamp(),
  }));
  await assertSucceeds(updateDoc(postRef, {
    text: 'Updated by the author',
    editedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(postRef, {
    audience: 'Only me',
    editedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(postRef, {
    authorId: 'bob',
    text: 'Attempt to change ownership',
    editedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(postRef, {
    text: 'x'.repeat(5001),
    editedAt: serverTimestamp(),
  }));
});


test('comment authors can edit only their own comment text', async () => {
  await seed('posts/comment-edit-post', {
    authorId: 'alice',
    text: 'Parent post',
    audience: 'Public',
    createdAt: new Date(),
  });
  await seed('posts/comment-edit-post/comments/comment-edit-1', {
    authorId: 'alice',
    authorName: 'Alice',
    text: 'Original comment',
    createdAt: new Date(),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const aliceComment = doc(aliceDb, 'posts/comment-edit-post/comments/comment-edit-1');
  const bobComment = doc(bobDb, 'posts/comment-edit-post/comments/comment-edit-1');

  await assertFails(updateDoc(bobComment, {
    text: 'Changed by another member',
    editedAt: serverTimestamp(),
  }));
  await assertSucceeds(updateDoc(aliceComment, {
    text: 'Corrected comment',
    editedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(aliceComment, {
    authorId: 'bob',
    text: 'Attempt to change comment owner',
    editedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(aliceComment, {
    text: '',
    editedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(aliceComment, {
    text: 'x'.repeat(2001),
    editedAt: serverTimestamp(),
  }));

  await seed('posts/comment-edit-post/comments/bob-comment-edit-1', {
    authorId: 'bob', authorName: 'Bob', text: 'Bob comment', createdAt: new Date(),
  });
  const bobOwnComment = doc(bobDb, 'posts/comment-edit-post/comments/bob-comment-edit-1');
  await assertSucceeds(updateDoc(bobOwnComment, {
    text: 'Bob edited before block', editedAt: serverTimestamp(),
  }));
  await seed('users/alice/blocked/bob', { uid: 'bob' });
  await assertFails(updateDoc(bobOwnComment, {
    text: 'Bob edited after block', editedAt: serverTimestamp(),
  }));
  await assertSucceeds(deleteDoc(bobOwnComment));
});


test('post likes and comments save even when the recipient disables activity alerts', async () => {
  await seed('posts/interaction-post', {
    authorId: 'alice', audience: 'Public', text: 'A public post', createdAt: new Date(),
  });
  await seed('users/alice/settings/privacy', {
    notifyLikes: false, notifyComments: false,
  });
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  // Primary interactions are independent writes and must succeed.
  await assertSucceeds(setDoc(doc(bobDb, 'posts/interaction-post/likes/bob'), {
    userId: 'bob', reaction: '👍', createdAt: serverTimestamp(),
  }));
  await assertSucceeds(setDoc(doc(bobDb, 'posts/interaction-post/comments/comment-1'), {
    authorId: 'bob', authorName: 'Bob', authorUsername: 'bob',
    text: 'A real comment', createdAt: serverTimestamp(),
  }));

  // Disabled alert preferences suppress only the secondary notifications.
  await assertFails(setDoc(doc(bobDb, 'users/alice/notifications/like-alert'), {
    type: 'post_like', actorUid: 'bob', recipientUid: 'alice',
    actorName: 'Bob', actorUsername: 'bob', postId: 'interaction-post',
    createdAt: serverTimestamp(), readAt: null,
  }));
  await assertFails(setDoc(doc(bobDb, 'users/alice/notifications/comment-alert'), {
    type: 'post_comment', actorUid: 'bob', recipientUid: 'alice',
    actorName: 'Bob', actorUsername: 'bob', postId: 'interaction-post',
    commentId: 'comment-1', createdAt: serverTimestamp(), readAt: null,
  }));
});

test('post activity notifications can be written after their like or comment is saved', async () => {
  await seed('posts/notify-post', {
    authorId: 'alice', audience: 'Public', text: 'Notify me about activity', createdAt: new Date(),
  });
  const bobDb = testEnv.authenticatedContext('bob').firestore();

  await assertSucceeds(setDoc(doc(bobDb, 'posts/notify-post/likes/bob'), {
    userId: 'bob', reaction: '❤️', createdAt: serverTimestamp(),
  }));
  await assertSucceeds(setDoc(doc(bobDb, 'users/alice/notifications/like-alert'), {
    type: 'post_like', actorUid: 'bob', recipientUid: 'alice',
    actorName: 'Bob', actorUsername: 'bob', postId: 'notify-post',
    createdAt: serverTimestamp(), readAt: null,
  }));

  await assertSucceeds(setDoc(doc(bobDb, 'posts/notify-post/comments/comment-1'), {
    authorId: 'bob', authorName: 'Bob', authorUsername: 'bob',
    text: 'A separate comment write', createdAt: serverTimestamp(),
  }));
  await assertSucceeds(setDoc(doc(bobDb, 'users/alice/notifications/comment-alert'), {
    type: 'post_comment', actorUid: 'bob', recipientUid: 'alice',
    actorName: 'Bob', actorUsername: 'bob', postId: 'notify-post',
    commentId: 'comment-1', createdAt: serverTimestamp(), readAt: null,
  }));
});

test('members can change only their own post reaction to an allowed reaction', async () => {
  await seed('posts/reaction-post', { authorId: 'alice', audience: 'Public' });
  await seed('posts/reaction-post/likes/bob', {
    userId: 'bob', reaction: '👍', createdAt: new Date(),
  });
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobLike = doc(bobDb, 'posts/reaction-post/likes/bob');

  await assertSucceeds(updateDoc(bobLike, { reaction: '❤️' }));
  await assertFails(updateDoc(doc(aliceDb, 'posts/reaction-post/likes/bob'), {
    reaction: '😂',
  }));
  await assertFails(updateDoc(bobLike, { reaction: '🔥' }));
  await assertFails(updateDoc(bobLike, { userId: 'alice', reaction: '😡' }));
  await assertFails(updateDoc(bobLike, { createdAt: serverTimestamp(), reaction: '😢' }));
});


test('members can reply to an existing top-level comment but cannot create nested or orphan replies', async () => {
  await seed('posts/reply-post', {
    authorId: 'alice', text: 'Post for replies', audience: 'Public', createdAt: new Date(),
  });
  await seed('posts/reply-post/comments/root-comment', {
    authorId: 'alice', authorName: 'Alice', text: 'A top-level comment', createdAt: new Date(),
  });
  await seed('posts/reply-post/comments/existing-reply', {
    authorId: 'bob', authorName: 'Bob', text: 'An existing reply',
    parentCommentId: 'root-comment', createdAt: new Date(),
  });

  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const replyRef = doc(bobDb, 'posts/reply-post/comments/new-reply');
  await assertSucceeds(setDoc(replyRef, {
    authorId: 'bob', authorName: 'Bob', text: 'A valid reply',
    parentCommentId: 'root-comment', createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(bobDb, 'posts/reply-post/comments/orphan-reply'), {
    authorId: 'bob', text: 'Reply to missing comment',
    parentCommentId: 'missing-comment', createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(bobDb, 'posts/reply-post/comments/nested-reply'), {
    authorId: 'bob', text: 'Reply to a reply',
    parentCommentId: 'existing-reply', createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(bobDb, 'posts/reply-post/comments/empty-reply'), {
    authorId: 'bob', text: '  ',
    parentCommentId: 'root-comment', createdAt: serverTimestamp(),
  }));
});


test('members can repost only a reference to an existing public post', async () => {
  await seed('users/bob/settings/privacy', { futurePosts: 'Friends' });
  await seed('posts/public-original', {
    authorId: 'alice', authorName: 'Alice', authorUsername: 'alice',
    authorPhotoURL: 'https://example.com/alice.png', text: 'A public announcement',
    mediaUrl: '', mediaType: '', audience: 'Public', createdAt: new Date(),
  });
  await seed('posts/private-original', {
    authorId: 'alice', text: 'A private update', audience: 'Friends', createdAt: new Date(),
  });
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  await assertSucceeds(setDoc(doc(bobDb, 'posts/valid-repost'), {
    authorId: 'bob', authorName: 'Bob', authorUsername: 'bob', authorPhotoURL: '',
    text: 'Sharing this with my friends', audience: 'Friends',
    createdAt: serverTimestamp(), sharedPost: { postId: 'public-original' },
  }));
  await assertFails(setDoc(doc(bobDb, 'posts/private-repost'), {
    authorId: 'bob', text: '', audience: 'Friends',
    createdAt: serverTimestamp(), sharedPost: { postId: 'private-original' },
  }));
  await assertFails(setDoc(doc(bobDb, 'posts/missing-source-repost'), {
    authorId: 'bob', text: '', audience: 'Friends',
    createdAt: serverTimestamp(), sharedPost: { postId: 'missing-original' },
  }));
  await assertFails(setDoc(doc(bobDb, 'posts/forged-snapshot-repost'), {
    authorId: 'bob', text: '', audience: 'Friends',
    createdAt: serverTimestamp(), sharedPost: { postId: 'public-original', text: 'Forged copied content' },
  }));
  await assertFails(setDoc(doc(bobDb, 'posts/malformed-repost'), {
    authorId: 'bob', text: '', audience: 'Friends',
    createdAt: serverTimestamp(), sharedPost: 'public-original',
  }));
});


test('moderation audit entries can reference only matching report and appeal cases', async () => {
  await seed('reports/trace-report', {
    reporterId: 'alice', targetUid: 'bob', contentType: 'account',
    contentId: 'bob', reason: 'spam', details: 'Spam report',
    status: 'open', createdAt: new Date(),
  });
  await seed('moderationAppeals/trace-appeal', {
    uid: 'bob', reason: 'Please review my account restriction.',
    status: 'open', createdAt: new Date(),
  });
  const moderatorDb = testEnv.authenticatedContext('mod', { moderator: true }).firestore();

  const validReportBatch = writeBatch(moderatorDb);
  validReportBatch.update(doc(moderatorDb, 'reports/trace-report'), {
    status: 'reviewing',
    auditId: 'trace-valid-report',
  });
  validReportBatch.set(doc(moderatorDb, 'moderationActions/trace-valid-report'), {
    targetUid: 'bob', reportId: 'trace-report', moderatorUid: 'mod',
    action: 'report_review_started', reason: 'Reviewing reported case.',
    durationHours: null, createdAt: serverTimestamp(),
  });
  await assertSucceeds(validReportBatch.commit());
  const validAppealBatch = writeBatch(moderatorDb);
  validAppealBatch.update(doc(moderatorDb, 'moderationAppeals/trace-appeal'), {
    status: 'reviewing',
    reviewedAt: serverTimestamp(),
  });
  validAppealBatch.set(doc(moderatorDb, 'moderationActions/appeal_trace-appeal_reviewing'), {
    targetUid: 'bob', appealId: 'trace-appeal', moderatorUid: 'mod',
    action: 'appeal_review_started', reason: 'Reviewing appeal case.',
    durationHours: null, createdAt: serverTimestamp(),
  });
  await assertSucceeds(validAppealBatch.commit());

  await assertFails(setDoc(doc(moderatorDb, 'moderationActions/trace-wrong-report'), {
    targetUid: 'alice', reportId: 'trace-report', moderatorUid: 'mod',
    action: 'report_review_started', reason: 'Mismatched report target.',
    durationHours: null, createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(moderatorDb, 'moderationActions/trace-wrong-appeal'), {
    targetUid: 'alice', appealId: 'trace-appeal', moderatorUid: 'mod',
    action: 'appeal_review_started', reason: 'Mismatched appeal target.',
    durationHours: null, createdAt: serverTimestamp(),
  }));
});


test('legacy appeal notes must be preserved privately before the member note field can be cleared', async () => {
  const legacyNote = 'Legacy internal note that must never be exposed.';
  await seed('moderationAppeals/legacy-appeal-note', {
    uid: 'bob',
    reason: 'Please review my account restriction.',
    status: 'rejected',
    moderatorNote: legacyNote,
    createdAt: new Date(),
    reviewedAt: new Date(),
  });
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const moderatorDb = testEnv.authenticatedContext('mod', { moderator: true }).firestore();
  const appealRef = doc(moderatorDb, 'moderationAppeals/legacy-appeal-note');
  const memberRef = doc(bobDb, 'moderationAppeals/legacy-appeal-note');
  const privateNoteRef = doc(moderatorDb, 'moderationAppealNotes/legacy_legacy-appeal-note');

  await assertFails(getDoc(memberRef));
  await assertFails(updateDoc(appealRef, { moderatorNote: 'Changed note' }));
  // Clearing the legacy field without a matching private copy must fail.
  await assertFails(updateDoc(appealRef, { moderatorNote: null }));

  const migrationBatch = writeBatch(moderatorDb);
  migrationBatch.set(privateNoteRef, {
    appealId: 'legacy-appeal-note',
    targetUid: 'bob',
    moderatorUid: 'mod',
    status: 'rejected',
    note: legacyNote,
    createdAt: serverTimestamp(),
  });
  migrationBatch.update(appealRef, { moderatorNote: null });
  await assertSucceeds(migrationBatch.commit());

  const after = await assertSucceeds(getDoc(memberRef));
  assert.equal(after.data().moderatorNote, null);
  const preserved = await assertSucceeds(getDoc(privateNoteRef));
  assert.equal(preserved.data().note, legacyNote);
  await assertFails(getDoc(doc(bobDb, 'moderationAppealNotes/legacy_legacy-appeal-note')));
  await assertFails(updateDoc(appealRef, { moderatorNote: 'Re-added note' }));
});

test('appeal status is member-readable while moderator decision notes remain private', async () => {
  await seed('moderationAppeals/private-note-appeal', {
    uid: 'bob',
    reason: 'I believe the account restriction was applied in error.',
    status: 'rejected',
    moderatorNote: null,
    createdAt: new Date(),
    reviewedAt: new Date(),
  });
  await seed('moderationAppealNotes/appeal_private-note-appeal_rejected', {
    appealId: 'private-note-appeal',
    targetUid: 'bob',
    moderatorUid: 'mod',
    status: 'rejected',
    note: 'Internal evidence assessment for moderators only.',
    createdAt: new Date(),
  });

  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const moderatorDb = testEnv.authenticatedContext('mod', { moderator: true }).firestore();
  const appealRef = doc(bobDb, 'moderationAppeals/private-note-appeal');
  const privateNoteRef = doc(bobDb, 'moderationAppealNotes/appeal_private-note-appeal_rejected');

  await assertSucceeds(getDoc(appealRef));
  await assertFails(getDoc(privateNoteRef));
  await assertFails(getDocs(collection(bobDb, 'moderationAppealNotes')));
  await assertSucceeds(getDoc(doc(moderatorDb, 'moderationAppealNotes/appeal_private-note-appeal_rejected')));
  await seed('moderationAppeals/private-note-reviewing', {
    uid: 'bob',
    reason: 'Please review this separate appeal.',
    status: 'open',
    moderatorNote: null,
    createdAt: new Date(),
  });
  const reviewingAppealBatch = writeBatch(moderatorDb);
  reviewingAppealBatch.update(doc(moderatorDb, 'moderationAppeals/private-note-reviewing'), {
    status: 'reviewing',
    reviewedAt: serverTimestamp(),
  });
  reviewingAppealBatch.set(doc(moderatorDb, 'moderationActions/appeal_private-note-reviewing_reviewing'), {
    targetUid: 'bob',
    appealId: 'private-note-reviewing',
    moderatorUid: 'mod',
    action: 'appeal_review_started',
    reason: 'Reviewing appeal case.',
    durationHours: null,
    createdAt: serverTimestamp(),
  });
  reviewingAppealBatch.set(doc(moderatorDb, 'moderationAppealNotes/appeal_private-note-reviewing_reviewing'), {
    appealId: 'private-note-reviewing',
    targetUid: 'bob',
    moderatorUid: 'mod',
    status: 'reviewing',
    note: 'Moderator-only review note.',
    createdAt: serverTimestamp(),
  });
  await assertSucceeds(reviewingAppealBatch.commit());
  await assertSucceeds(getDoc(doc(moderatorDb, 'moderationAppealNotes/appeal_private-note-reviewing_reviewing')));
  await assertFails(setDoc(doc(moderatorDb, 'moderationAppealNotes/standalone-note'), {
    appealId: 'private-note-appeal',
    targetUid: 'bob',
    moderatorUid: 'mod',
    status: 'rejected',
    note: 'A note without a matching decision transition must be denied.',
    createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(bobDb, 'moderationAppealNotes/member-forged-note'), {
    appealId: 'private-note-appeal',
    targetUid: 'bob',
    moderatorUid: 'bob',
    status: 'rejected',
    note: 'Forged note',
    createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(moderatorDb, 'moderationAppealNotes/wrong-target-note'), {
    appealId: 'private-note-appeal',
    targetUid: 'alice',
    moderatorUid: 'mod',
    status: 'rejected',
    note: 'Mismatched target',
    createdAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(moderatorDb, 'moderationAppealNotes/appeal_private-note-appeal_rejected'), {
    note: 'Attempted alteration',
  }));
  await assertFails(deleteDoc(doc(moderatorDb, 'moderationAppealNotes/appeal_private-note-appeal_rejected')));
});

test('members can query only their own moderation appeal history', async () => {
  await seed('moderationAppeals/alice-appeal', {
    uid: 'alice', reason: 'Please review my account restriction.',
    status: 'open', moderatorNote: null, createdAt: new Date(),
  });
  await seed('moderationAppeals/bob-appeal', {
    uid: 'bob', reason: 'Please review my account restriction.',
    status: 'reviewing', moderatorNote: null, createdAt: new Date(),
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const ownAppeals = query(
    collection(aliceDb, 'moderationAppeals'),
    where('uid', '==', 'alice'),
    where('moderatorNote', '==', null),
    orderBy('createdAt', 'desc')
  );
  const otherAppeals = query(
    collection(aliceDb, 'moderationAppeals'),
    where('uid', '==', 'bob'),
    where('moderatorNote', '==', null),
    orderBy('createdAt', 'desc')
  );

  const result = await assertSucceeds(getDocs(ownAppeals));
  assert.equal(result.size, 1);
  assert.equal(result.docs[0].id, 'alice-appeal');
  await assertFails(getDocs(otherAppeals));
});

test('moderators can inspect a private-message report record but cannot read the private conversation or message directly', async () => {
  await seed('conversations/alice_bob', {
    participants: ['alice', 'bob'],
    createdBy: 'alice',
    lastMessage: 'Please stop contacting me.',
    lastSenderId: 'bob',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await seed('conversations/alice_bob/messages/reported-message', {
    text: 'Please stop contacting me.',
    senderId: 'bob',
    senderName: 'Bob',
    createdAt: new Date(),
    readAt: null,
  });
  await seed('reports/private-message-report', {
    reporterId: 'alice',
    targetUid: 'bob',
    contentType: 'message',
    contentId: 'reported-message',
    conversationId: 'alice_bob',
    reason: 'harassment',
    details: 'Repeated unwanted contact.',
    status: 'open',
    createdAt: new Date(),
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const moderatorDb = testEnv.authenticatedContext('mod', { moderator: true }).firestore();

  // The moderator can review the report metadata, but not use that report
  // as a back door into either participant's private conversation.
  await assertSucceeds(getDoc(doc(moderatorDb, 'reports/private-message-report')));
  await assertFails(getDoc(doc(moderatorDb, 'conversations/alice_bob')));
  await assertFails(getDoc(doc(moderatorDb, 'conversations/alice_bob/messages/reported-message')));

  // Both actual participants retain their normal access.
  await assertSucceeds(getDoc(doc(aliceDb, 'conversations/alice_bob/messages/reported-message')));
  await assertSucceeds(getDoc(doc(bobDb, 'conversations/alice_bob/messages/reported-message')));
});


test('report-linked account enforcement is denied for closed reports', async () => {
  await seed('reports/closed-enforcement-report', {
    reporterId: 'alice', targetUid: 'bob', contentType: 'account', contentId: 'bob',
    reason: 'spam', details: 'Closed report must not authorize new enforcement.',
    status: 'dismissed', createdAt: new Date(),
  });
  await seed('reports/open-enforcement-report', {
    reporterId: 'alice', targetUid: 'bob', contentType: 'account', contentId: 'bob',
    reason: 'spam', details: 'Open report may support enforcement.',
    status: 'open', createdAt: new Date(),
  });
  await seed('users/bob', { accountStatus: 'active', suspensionUntil: null });
  const moderatorDb = testEnv.authenticatedContext('mod', { moderator: true }).firestore();
  const closedBatch = writeBatch(moderatorDb);
  closedBatch.update(doc(moderatorDb, 'users/bob'), {
    accountStatus: 'active', suspensionUntil: null,
    moderationReason: 'Closed report enforcement must be denied.',
    moderationUpdatedAt: serverTimestamp(),
  });
  closedBatch.set(doc(moderatorDb, 'moderationAccounts/bob'), {
    uid: 'bob', accountStatus: 'active', suspensionUntil: null,
    reason: 'Closed report enforcement must be denied.',
    moderationActionId: 'closed-report-warning',
    warningCount: 1, latestWarning: 'Closed report enforcement must be denied.',
    warningAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  closedBatch.set(doc(moderatorDb, 'moderationActions/closed-report-warning'), {
    targetUid: 'bob', reportId: 'closed-enforcement-report', moderatorUid: 'mod',
    action: 'warning', reason: 'Closed report enforcement must be denied.',
    durationHours: null, createdAt: serverTimestamp(),
  });
  await assertFails(closedBatch.commit());

  const openBatch = writeBatch(moderatorDb);
  openBatch.update(doc(moderatorDb, 'users/bob'), {
    accountStatus: 'active', suspensionUntil: null,
    moderationReason: 'Open report enforcement is allowed.',
    moderationUpdatedAt: serverTimestamp(),
  });
  openBatch.set(doc(moderatorDb, 'moderationAccounts/bob'), {
    uid: 'bob', accountStatus: 'active', suspensionUntil: null,
    reason: 'Open report enforcement is allowed.',
    moderationActionId: 'open-report-warning',
    warningCount: 2, latestWarning: 'Open report enforcement is allowed.',
    warningAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  openBatch.set(doc(moderatorDb, 'moderationActions/open-report-warning'), {
    targetUid: 'bob', reportId: 'open-enforcement-report', moderatorUid: 'mod',
    action: 'warning', reason: 'Open report enforcement is allowed.',
    durationHours: null, createdAt: serverTimestamp(),
  });
  await assertSucceeds(openBatch.commit());
});

test('moderators cannot apply moderation actions to their own accounts', async () => {
  await seed('users/mod', {
    accountStatus: 'active',
    suspensionUntil: null,
  });

  const moderatorDb = testEnv.authenticatedContext('mod', { moderator: true }).firestore();

  await assertFails(updateDoc(doc(moderatorDb, 'users/mod'), {
    accountStatus: 'suspended',
    suspensionUntil: new Date(Date.now() + 60 * 60 * 1000),
    moderationReason: 'A moderator must not suspend their own account.',
    moderationUpdatedAt: serverTimestamp(),
  }));

  await assertFails(setDoc(doc(moderatorDb, 'moderationAccounts/mod'), {
    uid: 'mod',
    accountStatus: 'active',
    suspensionUntil: null,
    reason: 'Self-targeted moderation state must be denied.',
    warningCount: 0,
    latestWarning: '',
    warningAt: null,
    updatedAt: serverTimestamp(),
  }));

  await assertFails(setDoc(doc(moderatorDb, 'moderationActions/self-action'), {
    targetUid: 'mod',
    moderatorUid: 'mod',
    action: 'warning',
    reason: 'A moderator must not create a self-targeted action.',
    durationHours: null,
    createdAt: serverTimestamp(),
  }));

  await seed('users/alice', { accountStatus: 'active', suspensionUntil: null });
  await assertFails(setDoc(doc(moderatorDb, 'moderationActions/other-member-action'), {
    targetUid: 'alice',
    moderatorUid: 'mod',
    action: 'warning',
    reason: 'A moderator can still take action against another member.',
    durationHours: null,
    createdAt: serverTimestamp(),
  }));
  const otherMemberBatch = writeBatch(moderatorDb);
  otherMemberBatch.update(doc(moderatorDb, 'users/alice'), {
    accountStatus: 'active',
    suspensionUntil: null,
    moderationReason: 'A moderator can still take action against another member.',
    moderationUpdatedAt: serverTimestamp(),
  });
  otherMemberBatch.set(doc(moderatorDb, 'moderationAccounts/alice'), {
    uid: 'alice',
    accountStatus: 'active',
    suspensionUntil: null,
    reason: 'A moderator can still take action against another member.',
    moderationActionId: 'other-member-action',
    warningCount: 1,
    latestWarning: 'A moderator can still take action against another member.',
    warningAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  otherMemberBatch.set(doc(moderatorDb, 'moderationActions/other-member-action'), {
    targetUid: 'alice',
    moderatorUid: 'mod',
    action: 'warning',
    reason: 'A moderator can still take action against another member.',
    durationHours: null,
    createdAt: serverTimestamp(),
  });
  await assertSucceeds(otherMemberBatch.commit());
});

test('suspended and banned moderator accounts lose moderator access; expired suspensions regain it', async () => {
  await seed('reports/moderator-access-check', {
    reporterId: 'alice',
    targetUid: 'bob',
    contentType: 'account',
    contentId: 'bob',
    reason: 'spam',
    details: '',
    status: 'open',
    createdAt: new Date(),
  });
  await seed('moderationCaseNotes/moderator-access-note', {
    reportId: 'moderator-access-check',
    targetUid: 'bob',
    moderatorUid: 'mod',
    note: 'Private case note',
    createdAt: new Date(),
  });

  const moderatorDb = testEnv.authenticatedContext('mod', { moderator: true }).firestore();
  const reportRef = doc(moderatorDb, 'reports/moderator-access-check');
  const noteRef = doc(moderatorDb, 'moderationCaseNotes/moderator-access-note');

  await seed('users/mod', {
    accountStatus: 'suspended',
    suspensionUntil: new Date(Date.now() + 60 * 60 * 1000),
  });
  await assertFails(getDoc(reportRef));
  await assertFails(getDoc(noteRef));
  await assertFails(setDoc(doc(moderatorDb, 'moderationActions/suspended-mod-action'), {
    targetUid: 'bob',
    moderatorUid: 'mod',
    action: 'warning',
    reason: 'This must be denied while the moderator is suspended.',
    durationHours: null,
    createdAt: serverTimestamp(),
  }));

  await seed('users/mod', { accountStatus: 'banned', suspensionUntil: null });
  await assertFails(getDoc(reportRef));
  await assertFails(getDoc(noteRef));

  await seed('users/mod', {
    accountStatus: 'suspended',
    suspensionUntil: new Date(Date.now() - 60 * 60 * 1000),
  });
  await assertSucceeds(getDoc(reportRef));
  await assertSucceeds(getDoc(noteRef));
});

test('author-scoped friend feed queries can read posts from multiple confirmed friends', async () => {
  await seed('users/alice/friends/bob', { uid: 'bob' });
  await seed('users/bob/friends/alice', { uid: 'alice' });
  await seed('users/carol/friends/bob', { uid: 'bob' });
  await seed('users/bob/friends/carol', { uid: 'carol' });
  await seed('posts/alice-friends-post', {
    authorId: 'alice', audience: 'Friends', text: 'Alice friends post', createdAt: new Date(),
  });
  await seed('posts/carol-friends-post', {
    authorId: 'carol', audience: 'Friends of friends', text: 'Carol friends post', createdAt: new Date(),
  });

  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const [alicePosts, carolPosts] = await Promise.all([
    assertSucceeds(getDocs(query(
      collection(bobDb, 'posts'),
      where('authorId', '==', 'alice'),
      where('audience', 'in', ['Friends', 'Friends of friends']),
      orderBy('createdAt', 'desc')
    ))),
    assertSucceeds(getDocs(query(
      collection(bobDb, 'posts'),
      where('authorId', '==', 'carol'),
      where('audience', 'in', ['Friends', 'Friends of friends']),
      orderBy('createdAt', 'desc')
    )))
  ]);
  assert.equal(alicePosts.size + carolPosts.size, 2);
});

test('members can replace their own stale terminal friend request with a fresh request', async () => {
  await seed('friendRequests/alice_bob', {
    fromUid: 'alice', toUid: 'bob', status: 'rejected', createdAt: new Date(),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const requestRef = doc(aliceDb, 'friendRequests/alice_bob');
  const previous = await assertSucceeds(getDoc(requestRef));
  assert.equal(previous.data().status, 'rejected');
  await assertSucceeds(deleteDoc(requestRef));
  await assertSucceeds(setDoc(requestRef, {
    fromUid: 'alice', toUid: 'bob', status: 'pending', createdAt: serverTimestamp(),
  }));
});

test('batched friend feed query can read posts from multiple confirmed friends', async () => {
  await seed('users/alice/friends/bob', { uid: 'bob' });
  await seed('users/bob/friends/alice', { uid: 'alice' });
  await seed('users/carol/friends/bob', { uid: 'bob' });
  await seed('users/bob/friends/carol', { uid: 'carol' });
  await seed('posts/alice-friends-post', {
    authorId: 'alice', audience: 'Friends', text: 'Alice friends post', createdAt: new Date(),
  });
  await seed('posts/carol-friends-post', {
    authorId: 'carol', audience: 'Friends', text: 'Carol friends post', createdAt: new Date(),
  });

  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const batchedFriendQuery = await assertSucceeds(getDocs(query(
    collection(bobDb, 'posts'),
    where('authorId', 'in', ['alice', 'carol']),
    where('audience', '==', 'Friends'),
    orderBy('createdAt', 'desc')
  )));
  assert.equal(batchedFriendQuery.size, 2);
});


test('comment authors cannot edit comments after losing access to the parent post', async () => {
  await seed('posts/friends-only-comment-edit', {
    authorId: 'alice', audience: 'Friends', text: 'Friends-only post', createdAt: new Date(),
  });
  await seed('posts/friends-only-comment-edit/comments/bob-comment', {
    authorId: 'bob', text: 'Bob comment', createdAt: new Date(),
  });
  await seed('users/alice/friends/bob', { uid: 'bob' });
  await seed('users/bob/friends/alice', { uid: 'alice' });

  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const commentRef = doc(bobDb, 'posts/friends-only-comment-edit/comments/bob-comment');
  await assertSucceeds(updateDoc(commentRef, {
    text: 'Edited while still friends', editedAt: serverTimestamp(),
  }));

  await testEnv.withSecurityRulesDisabled(async (context) => {
    await deleteDoc(doc(context.firestore(), 'users/bob/friends/alice'));
  });
  await assertFails(updateDoc(commentRef, {
    text: 'Edited after friendship ended', editedAt: serverTimestamp(),
  }));
});


test('OBS overlay feeds expose only bounded sanitized alerts through the random live overlay key', async () => {
  await seed('liveStreams/obs-live-room', {
    hostUid: 'alice', hostName: 'Alice', title: 'OBS alert test',
    category: 'Talk', coverImageURL: '', status: 'live',
    createdAt: new Date(), lastHeartbeat: new Date(),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const publicDb = testEnv.unauthenticatedContext().firestore();
  const overlayKey = 'a7c83b7e-4d9a-4e8f-a13b-9a7c83b7e4d9';
  const feedPath = `liveStreams/obs-live-room/overlayFeeds/${overlayKey}`;
  const feedRef = doc(aliceDb, feedPath);

  await assertSucceeds(setDoc(feedRef, {
    hostUid: 'alice', createdAt: serverTimestamp(),
  }));
  await assertFails(getDoc(feedRef));
  await assertFails(setDoc(doc(bobDb, feedPath), {
    hostUid: 'bob', createdAt: serverTimestamp(),
  }));

  const eventPath = `${feedPath}/events/comment_1`;
  await assertSucceeds(setDoc(doc(aliceDb, eventPath), {
    eventType: 'comment', displayName: 'Bob', message: 'Hello everyone',
    emoji: '', viewerCount: 0, createdAt: serverTimestamp(),
  }));
  await assertSucceeds(setDoc(doc(aliceDb, `${feedPath}/events/heart_1`), {
    eventType: 'heart', displayName: 'Bob', message: 'sent a heart',
    emoji: '', viewerCount: 0, createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(bobDb, `${feedPath}/events/forged`), {
    eventType: 'gift', displayName: 'Mallory', message: 'sent a gift',
    emoji: '🎁', viewerCount: 0, createdAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(aliceDb, eventPath), { message: 'Changed' }));

  const eventQuery = query(
    collection(publicDb, `${feedPath}/events`),
    orderBy('createdAt', 'desc'),
    limit(10)
  );
  const publicEvents = await assertSucceeds(getDocs(eventQuery));
  assert.equal(publicEvents.size, 2);
  assert.equal(publicEvents.docs.find((item) => item.id === 'comment_1')?.data().message, 'Hello everyone');
  assert.equal(publicEvents.docs.find((item) => item.id === 'heart_1')?.data().message, 'sent a heart');
  await assertFails(getDocs(query(
    collection(publicDb, `${feedPath}/events`),
    orderBy('createdAt', 'desc')
  )));
  await assertFails(getDocs(query(
    collection(publicDb, 'liveStreams', 'obs-live-room', 'overlayFeeds', 'wrong-secret', 'events'),
    orderBy('createdAt', 'desc'),
    limit(10)
  )));
  await assertFails(getDocs(query(
    collection(bobDb, `${feedPath}/events`),
    orderBy('createdAt', 'desc'),
    limit(10)
  )));

  await seed('liveStreams/obs-live-room', {
    hostUid: 'alice', status: 'ended',
  });
  await assertFails(getDocs(eventQuery));
});

test('Live Q&A requires host enablement, limits viewer questions and lets only the host moderate them', async () => {
  await seed('liveStreams/qna-live-room', {
    hostUid: 'alice', hostName: 'Alice', title: 'Ask me anything',
    category: 'Talk', coverImageURL: '', qnaEnabled: true, status: 'live',
    createdAt: new Date(), lastHeartbeat: new Date(),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const malloryDb = testEnv.authenticatedContext('mallory').firestore();
  const streamRef = doc(aliceDb, 'liveStreams/qna-live-room');
  const questionRef = doc(bobDb, 'liveStreams/qna-live-room/questions/bob-question');
  const bobLimiter = doc(bobDb, 'liveStreams/qna-live-room/questionRateLimits/bob');

  const questionBatch = writeBatch(bobDb);
  questionBatch.set(questionRef, {
    senderUid: 'bob', senderName: 'Bob', text: 'Can you explain this topic?',
    status: 'open', pinned: false, createdAt: serverTimestamp(),
  });
  questionBatch.set(bobLimiter, {
    uid: 'bob', questionId: 'bob-question', lastQuestionAt: serverTimestamp(),
  });
  await assertSucceeds(questionBatch.commit());

  const visibleQuestions = await assertSucceeds(getDocs(query(
    collection(bobDb, 'liveStreams', 'qna-live-room', 'questions'),
    orderBy('createdAt', 'desc'),
    limit(30)
  )));
  assert.equal(visibleQuestions.size, 1);
  await assertFails(getDocs(collection(bobDb, 'liveStreams', 'qna-live-room', 'questions')));

  await assertSucceeds(updateDoc(doc(aliceDb, 'liveStreams/qna-live-room/questions/bob-question'), {
    pinned: true, updatedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(malloryDb, 'liveStreams/qna-live-room/questions/bob-question'), {
    pinned: false, updatedAt: serverTimestamp(),
  }));
  await assertSucceeds(updateDoc(doc(aliceDb, 'liveStreams/qna-live-room/questions/bob-question'), {
    status: 'answered', pinned: false, updatedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(aliceDb, 'liveStreams/qna-live-room/questions/bob-question'), {
    status: 'dismissed', pinned: false, updatedAt: serverTimestamp(),
  }));

  const tooSoonBatch = writeBatch(bobDb);
  tooSoonBatch.set(doc(bobDb, 'liveStreams/qna-live-room/questions/bob-question-2'), {
    senderUid: 'bob', senderName: 'Bob', text: 'A second question too soon',
    status: 'open', pinned: false, createdAt: serverTimestamp(),
  });
  tooSoonBatch.set(bobLimiter, {
    uid: 'bob', questionId: 'bob-question-2', lastQuestionAt: serverTimestamp(),
  });
  await assertFails(tooSoonBatch.commit());

  await assertFails(setDoc(doc(aliceDb, 'liveStreams/qna-live-room/questions/host-question'), {
    senderUid: 'alice', senderName: 'Alice', text: 'Host cannot submit viewer questions',
    status: 'open', pinned: false, createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(malloryDb, 'liveStreams/qna-live-room/questions/forged-question'), {
    senderUid: 'bob', senderName: 'Bob', text: 'Forged sender',
    status: 'open', pinned: false, createdAt: serverTimestamp(),
  }));

  await assertSucceeds(updateDoc(streamRef, { qnaEnabled: false }));
  const pausedQuestionBatch = writeBatch(malloryDb);
  pausedQuestionBatch.set(doc(malloryDb, 'liveStreams/qna-live-room/questions/after-pause'), {
    senderUid: 'mallory', senderName: 'Mallory', text: 'Q&A is paused',
    status: 'open', pinned: false, createdAt: serverTimestamp(),
  });
  pausedQuestionBatch.set(doc(malloryDb, 'liveStreams/qna-live-room/questionRateLimits/mallory'), {
    uid: 'mallory', questionId: 'after-pause', lastQuestionAt: serverTimestamp(),
  });
  await assertFails(pausedQuestionBatch.commit());
});

test('live hosts can publish and close polls while each viewer can cast only one valid vote', async () => {
  await seed('liveStreams/poll-live-room', {
    hostUid: 'alice', hostName: 'Alice', title: 'Community chat',
    category: 'Talk', coverImageURL: '', status: 'live',
    createdAt: new Date(), lastHeartbeat: new Date(),
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const malloryDb = testEnv.authenticatedContext('mallory').firestore();
  const pollRef = doc(aliceDb, 'liveStreams/poll-live-room/polls/community-question');

  await assertSucceeds(setDoc(pollRef, {
    hostUid: 'alice',
    question: 'Which topic should we discuss?',
    options: ['Technology', 'Business', 'Education'],
    status: 'open',
    createdAt: serverTimestamp(),
  }));

  await assertFails(setDoc(doc(bobDb, 'liveStreams/poll-live-room/polls/forged-poll'), {
    hostUid: 'bob',
    question: 'A viewer cannot create a host poll.',
    options: ['Yes', 'No'],
    status: 'open',
    createdAt: serverTimestamp(),
  }));

  const bobVote = doc(bobDb, 'liveStreams/poll-live-room/polls/community-question/votes/bob');
  await assertSucceeds(setDoc(bobVote, {
    uid: 'bob', option: 'Technology', createdAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(aliceDb, 'liveStreams/poll-live-room/polls/community-question/votes/alice'), {
    uid: 'alice', option: 'Technology', createdAt: serverTimestamp(),
  }));

  await assertFails(setDoc(doc(malloryDb, 'liveStreams/poll-live-room/polls/community-question/votes/mallory'), {
    uid: 'mallory', option: 'An option not in this poll', createdAt: serverTimestamp(),
  }));

  await assertFails(updateDoc(bobVote, { option: 'Business' }));
  await assertFails(setDoc(doc(bobDb, 'liveStreams/poll-live-room/polls/community-question/votes/bob'), {
    uid: 'bob', option: 'Business', createdAt: serverTimestamp(),
  }));

  await assertSucceeds(updateDoc(pollRef, {
    status: 'closed', closedAt: serverTimestamp(),
  }));

  await assertFails(setDoc(doc(malloryDb, 'liveStreams/poll-live-room/polls/community-question/votes/mallory'), {
    uid: 'mallory', option: 'Education', createdAt: serverTimestamp(),
  }));
});


test('post view notifications are atomic and view receipts remain private to the post owner', async () => {
  await seed('posts/post-view-1', {
    authorId: 'bob', audience: 'Public', text: 'A public post', createdAt: new Date(),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const malloryDb = testEnv.authenticatedContext('mallory').firestore();
  const batch = writeBatch(aliceDb);
  batch.set(doc(aliceDb, 'posts/post-view-1/views/alice'), {
    userId: 'alice', userName: 'Alice', username: 'alice', photoURL: '', viewedAt: serverTimestamp(),
  });
  batch.set(doc(aliceDb, 'users/bob/notifications/post-view-alert'), {
    type: 'post_view', actorUid: 'alice', recipientUid: 'bob',
    actorName: 'Alice', actorUsername: 'alice', postId: 'post-view-1',
    createdAt: serverTimestamp(), readAt: null,
  });
  await assertSucceeds(batch.commit());
  await assertSucceeds(getDocs(collection(bobDb, 'posts/post-view-1/views')));
  await assertSucceeds(getDoc(doc(aliceDb, 'posts/post-view-1/views/alice')));
  await assertFails(getDocs(collection(aliceDb, 'posts/post-view-1/views')));
  await assertFails(getDoc(doc(malloryDb, 'posts/post-view-1/views/alice')));
});

test('Story view notifications are tied to an unexpired visible Story view receipt', async () => {
  await seed('stories/story-view-1', {
    authorId: 'bob', audience: 'Public', mediaUrl: 'https://example.com/story.jpg',
    mediaType: 'image', caption: '', createdAt: new Date(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const batch = writeBatch(aliceDb);
  batch.set(doc(aliceDb, 'stories/story-view-1/views/alice'), {
    userId: 'alice', userName: 'Alice', username: 'alice', photoURL: '', viewedAt: serverTimestamp(),
  });
  batch.set(doc(aliceDb, 'users/bob/notifications/story-view-alert'), {
    type: 'story_view', actorUid: 'alice', recipientUid: 'bob',
    actorName: 'Alice', actorUsername: 'alice', storyId: 'story-view-1',
    createdAt: serverTimestamp(), readAt: null,
  });
  await assertSucceeds(batch.commit());
  await assertSucceeds(getDocs(collection(bobDb, 'stories/story-view-1/views')));
});


test('members can save the post and picture view notification preference', async () => {
  await seed('users/alice', { accountStatus: 'active', email: 'alice@example.com' });
  const aliceDb = testEnv.authenticatedContext('alice', { email: 'alice@example.com' }).firestore();
  await assertSucceeds(setDoc(doc(aliceDb, 'users/alice/settings/privacy'), {
    futurePosts: 'Friends', storyAudience: 'Friends', friendsList: 'Only me',
    profileDetails: 'Public', taggedPosts: 'Friends', whoCanPostOnTimeline: 'Friends',
    whoCanSendRequests: 'Everyone', whoCanMessage: 'Friends', emailLookup: 'Friends',
    phoneLookup: 'Only me', searchEngineLink: false, timelineReview: true,
    tagReview: true, activeStatus: true, readReceipts: true,
    notifyFriendRequests: true, notifyMessages: true, notifyComments: true,
    notifyLikes: true, notifyStories: true, notifyPostViews: false,
    updatedAt: serverTimestamp(),
  }));
});


test('disabled post-view alerts still allow the private view receipt', async () => {
  await seed('users/bob/settings/privacy', { notifyPostViews: false });
  await seed('posts/post-view-disabled', {
    authorId: 'bob', audience: 'Public', createdAt: new Date(),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const batch = writeBatch(aliceDb);
  batch.set(doc(aliceDb, 'posts/post-view-disabled/views/alice'), {
    userId: 'alice', userName: 'Alice', username: 'alice', photoURL: '', viewedAt: serverTimestamp(),
  });
  batch.set(doc(aliceDb, 'users/bob/notifications/post-view-disabled-alert'), {
    type: 'post_view', actorUid: 'alice', recipientUid: 'bob',
    actorName: 'Alice', actorUsername: 'alice', postId: 'post-view-disabled',
    createdAt: serverTimestamp(), readAt: null,
  });
  await assertFails(batch.commit());
  await assertSucceeds(setDoc(doc(aliceDb, 'posts/post-view-disabled/views/alice'), {
    userId: 'alice', userName: 'Alice', username: 'alice', photoURL: '', viewedAt: serverTimestamp(),
  }));
});

test('disabled Story alerts still allow the private Story view receipt', async () => {
  await seed('users/bob/settings/privacy', { notifyStories: false });
  await seed('stories/story-view-disabled', {
    authorId: 'bob', audience: 'Public', mediaUrl: 'https://example.com/story.jpg',
    mediaType: 'image', caption: '', createdAt: new Date(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const batch = writeBatch(aliceDb);
  batch.set(doc(aliceDb, 'stories/story-view-disabled/views/alice'), {
    userId: 'alice', userName: 'Alice', username: 'alice', photoURL: '', viewedAt: serverTimestamp(),
  });
  batch.set(doc(aliceDb, 'users/bob/notifications/story-view-disabled-alert'), {
    type: 'story_view', actorUid: 'alice', recipientUid: 'bob',
    actorName: 'Alice', actorUsername: 'alice', storyId: 'story-view-disabled',
    createdAt: serverTimestamp(), readAt: null,
  });
  await assertFails(batch.commit());
  await assertSucceeds(setDoc(doc(aliceDb, 'stories/story-view-disabled/views/alice'), {
    userId: 'alice', userName: 'Alice', username: 'alice', photoURL: '', viewedAt: serverTimestamp(),
  }));
});


test('confirmed friends can load Friends and Friends of friends Stories with scoped listeners', async () => {
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
  await seed('users/alice/friends/bob', { uid: 'bob' });
  await seed('users/bob/friends/alice', { uid: 'alice' });
  await seed('stories/alice-friends-story', {
    authorId: 'alice',
    audience: 'Friends',
    expiresAt,
  });
  await seed('stories/alice-fof-story', {
    authorId: 'alice',
    audience: 'Friends of friends',
    expiresAt,
  });

  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const friendStories = await assertSucceeds(getDocs(query(
    collection(bobDb, 'stories'),
    where('authorId', '==', 'alice'),
    where('audience', 'in', ['Friends', 'Friends of friends']),
    where('expiresAt', '>', new Date()),
    orderBy('expiresAt', 'desc'),
    limit(40)
  )));
  assert.deepEqual(
    friendStories.docs.map((story) => story.id).sort(),
    ['alice-fof-story', 'alice-friends-story']
  );
});
