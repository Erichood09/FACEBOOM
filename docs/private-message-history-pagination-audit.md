# Private conversation history pagination audit

## Finding: opening a conversation subscribes to its entire message history

### Evidence

In `src/MessagesPanel.jsx`, the selected-conversation effect builds a query over:

```js
collection(db, 'conversations', selectedConversation.id, 'messages'),
orderBy('createdAt', 'asc')
```

It does not apply `limit()`, `startAfter()`, or another pagination boundary. The component then subscribes with `onSnapshot` and maps every returned document into the `messages` state.

The Firestore rules permit conversation participants to read the messages subcollection (subject to current block checks), but do not impose a per-query message-count limit. The UI therefore has no bounded initial history window.

### Impact

As a conversation grows, opening it can download and render an increasingly large history. The initial snapshot and subsequent listener updates can increase read volume, memory use, rendering work, and time to open the chat. A participant returning to an old conversation may pay the cost of loading the entire history even when only recent messages are immediately needed.

This is a scalability and performance concern, not evidence of unauthorized access. Current rules still restrict reads to conversation participants and reject blocked pairs.

### Recommended correction

- Load a bounded newest-message page first (for example, the latest 50 messages) and display it in chronological order.
- Provide an explicit “Load older messages” action using a stable Firestore document cursor; keep the live listener bounded to the newest window.
- Avoid resetting the historical cursor when newer messages arrive. Track the live window and older-page cursor separately.
- Deduplicate messages by document ID when combining live and historical pages.
- On conversation change or unmount, unsubscribe and reset cursor/loading state so messages from the prior conversation cannot remain visible.
- Confirm the desired behavior for read receipts across pages; do not mark unseen older messages read merely because a page was fetched.
- Add tests for large histories, concurrent new messages while paging, duplicate prevention, switching conversations, listener cleanup, and blocked-pair denial.

### Scope and safety

This is a source-level finding, not a load test or measured billing analysis. This review is documentation-only. No application code, Firestore rules, production data, credentials, billing, IAM, or deployment were changed. No tests were run.
