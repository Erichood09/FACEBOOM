# Inbox and friend-request listener volume audit

## Findings

### 1. Messenger inbox listener reads every conversation summary

`src/MessagesPanel.jsx` subscribes to the signed-in member's complete `users/{uid}/inbox` collection, ordered by `updatedAt`, without a query limit. The inbox summary count can grow throughout the lifetime of an account, so each initial listener load and subsequent listener maintenance can include an ever-growing set of conversation documents.

The individual conversation message listener is already bounded to the latest 50 messages with cursor-based older-message loading. That does not bound the separate inbox-summary listener.

**Safe direction:** introduce inbox pagination using a stable `updatedAt` ordering plus a deterministic document-ID tie-breaker, retain a small real-time window for the newest conversations, and load older summaries with `startAfter`. Preserve the existing block-list gate before rendering previews. Ensure a conversation that becomes active moves into the live window without duplicating or losing older entries.

### 2. Friends panel subscribes to all historical friend-request records

`src/FriendsPanel.jsx` creates incoming and outgoing real-time queries filtered by `toUid` / `fromUid`, then filters to `status === 'pending'` in the client callback. Accepted and other historical request documents therefore still enter the listener even though those two UI lists only display pending requests.

The same component separately reads accepted requests during an explicit unfriend/cleanup action. That cleanup path has a different purpose and must not be accidentally removed when optimizing the live pending-request listeners.

**Safe direction:** after validating Firestore query authorization and required composite indexes in the emulator, constrain the two live listeners to `status == 'pending'` server-side. Keep the explicit cleanup lookup for accepted records and preserve deterministic request IDs and the existing block checks. Do not add an arbitrary limit that could hide pending requests.

### 3. Friends list listener is also unbounded

`src/FriendsPanel.jsx` subscribes to the complete `users/{uid}/friends` subcollection. This is currently used to populate the member's friends list and related UI. As the list grows, its initial read and real-time listener set grow with it.

**Safe direction:** use cursor-based friend-list pagination and a bounded recent/first page, with a deliberate refresh strategy for changes outside the loaded page. Preserve full friend access through pagination; do not cap the total number of friends or silently omit older entries.

## Regression and performance coverage

- The newest inbox conversations remain ordered correctly as messages arrive, including equal activity timestamps.
- Older inbox pages can be loaded without duplicates, gaps, or jumping rows.
- Blocked conversations remain hidden before any inbox preview is rendered.
- Pending incoming and outgoing requests remain complete and update in real time.
- Accepted-request cleanup still removes the correct historical request records.
- The friends list can be traversed fully, and new friendships appear without duplicate entries.
- Listener document counts stay bounded to the active page/window rather than total account history.

## Scope and safety

This is a source-level scalability audit, not a measured production incident. No application code, Firestore rules, indexes, data, credentials, IAM, billing, or deployment were changed. No arbitrary query limits are proposed as a substitute for pagination. Any server-side pending-request filter must first be verified against the current Firestore rules and emulator tests.
