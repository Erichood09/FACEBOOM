# Inbox and friend-request listener volume audit

**Status:** The three original findings below are resolved in the current `main` source. This document was stale and has been corrected after a source review on 2026-12-11.

## 1. Messenger inbox listener — bounded live window implemented

`src/MessagesPanel.jsx` subscribes to the signed-in member's own `users/{uid}/inbox` path ordered by `updatedAt` descending with `limit(50)`. Older conversations are fetched separately in pages of 50 using `startAfter(inboxCursorRef.current)`. The client merges pages by conversation ID and sorts the combined result for display.

The latest 50 remain live. Once older pages have been loaded, the pagination cursor is held rather than reset by each new snapshot, avoiding a moving cursor that could skip or duplicate older entries. The inbox remains hidden until both block-list directions have loaded successfully; blocked conversations are filtered before previews render.

The individual conversation listener is also bounded to the latest 50 messages, with older messages loaded by cursor.

**Remaining verification:** the source has a bounded first page and cursor-based pagination. A signed-in two-account browser test and production-scale listener/read measurement have not been performed.

## 2. Friend-request listeners — server-side pending filter implemented

`src/FriendsPanel.jsx` now constrains incoming requests by both `toUid == user.uid` and `status == 'pending'`, and outgoing requests by both `fromUid == user.uid` and `status == 'pending'`. Historical accepted/rejected records are therefore not transferred by the live pending-request listeners.

The Firestore `friendRequests` list rule authorizes only records where the signed-in member is the sender or recipient and neither side has blocked the other. The query predicates narrow those authorized records to the current member's pending inbox/outbox. The explicit accepted-request cleanup path remains separate and was not removed.

**Remaining verification:** automated Firestore rules tests run in CI; no production two-account browser test was performed for this audit update.

## 3. Friends list listener — bounded page implemented

`src/FriendsPanel.jsx` subscribes to the first 50 friends ordered by `friendSince` descending and document ID ascending. Older friends are retrieved through a cursor-based page loader. This preserves access to the complete list without subscribing to the entire friends subcollection at once.

**Remaining verification:** source-level pagination is present. No large-account load test or production read-volume measurement was performed.

## Regression and performance coverage

- Keep the inbox live window bounded at 50 and preserve stable cursor pagination for older conversations.
- Verify a conversation that receives a new message moves into the live window without losing older entries or duplicating rows.
- Keep blocked conversations hidden until both block directions are loaded; fail closed on block-list errors.
- Keep incoming and outgoing friend-request listeners filtered by `status == 'pending'`.
- Preserve deterministic friend-request IDs, block checks, and accepted-request cleanup.
- Keep the friends list traversable through pagination without silently capping the total number of friends.
- Measure listener document counts and read volume with accounts containing large inboxes and friend lists before claiming production-scale performance.

## Scope and safety

This correction updates documentation only. No application code, Firestore rules, indexes, user data, credentials, IAM, billing, or deployment settings are changed. The findings are based on source inspection and the existing automated test suite; they are not a substitute for signed-in browser tests or production performance measurements.
