# Inbox and Friends listener volume audit

## Scope

This review covers the real-time inbox and relationship listeners in `src/MessagesPanel.jsx` and `src/FriendsPanel.jsx`. It is a source-level review; no production usage metrics or load test were available.

## Finding 1: Messenger inbox subscribes to every conversation summary

`src/MessagesPanel.jsx` creates an `onSnapshot` listener on the signed-in member's complete `users/{uid}/inbox` subcollection, ordered by `updatedAt desc`, without a `limit()`. Every inbox summary is downloaded initially and the listener remains active for every conversation, even when the member is viewing only one conversation or searching for a new person.

The per-conversation message history itself already uses a bounded live window of 50 messages with older-page loading. That does not bound the separate inbox-summary listener.

**Risk:** Members with long-lived accounts and many conversations accumulate an increasingly large initial inbox read and ongoing listener set. Re-rendering the entire conversation array on changes also scales with inbox size.

**Safe direction:** Introduce cursor-based inbox pages and keep the live listener limited to the newest page. Preserve conversation ordering when an existing conversation receives a new message, and avoid duplicates or gaps when a conversation moves between pages. Keep unread/last-message summary correctness and direct notification-to-conversation navigation. Do not silently cap the inbox at a fixed number without a way to reach older conversations.

## Finding 2: Friends panel subscribes to complete friend-request history and friend list

`src/FriendsPanel.jsx` creates separate real-time listeners for incoming and outgoing `friendRequests` filtered by `toUid` and `fromUid`, respectively, but does not filter `status` in Firestore. It then filters each snapshot to pending requests in the client. Consequently, accepted, rejected, or otherwise non-pending request documents may continue to be downloaded even though the UI only retains pending entries.

The same component also subscribes to the complete `users/{uid}/friends` subcollection without pagination. This supports the full Friends tab and friend count, but its initial read and live snapshot grow with the member's friend list.

**Risk:** Historical request records increase the request listener's read volume; large friend lists increase initial reads, live update payloads, and client memory.

**Safe direction:** Evaluate server-side `status == pending` constraints for incoming/outgoing request listeners, including required composite indexes and Firestore rules/emulator coverage. Preserve any product requirement for viewing request history separately rather than mixing it into the pending-request listener. For friends, use cursor pagination and a clearly defined count strategy while retaining complete access to the list; do not truncate the user's friends or break privacy/block checks.

## Required regression coverage

- Incoming and outgoing pending request lists remain correct for pending, accepted, rejected, deleted, and blocked relationships.
- Firestore rules still deny reads when either participant has blocked the other; query changes must not weaken access rules.
- New and updated conversations move to the correct inbox position without duplicates, missing rows, or stale ordering across page boundaries.
- Older inbox pages remain reachable and notification deep-links still open the intended conversation.
- Friend pagination preserves stable ordering and does not omit or duplicate friends when records change between page loads.
- Friend-list visibility and block-related fail-closed behavior remain enforced.

## Scope and authorization boundary

This document records source-level risks and implementation guidance only. No app code, Firestore rules/data, indexes, credentials, IAM, backend, or deployment were changed. Implementing a trusted aggregate/count service or changing server-side access boundaries requires a separately reviewed design and explicit authorization where privileged backend access is involved.
