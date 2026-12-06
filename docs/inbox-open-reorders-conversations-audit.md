# Inbox conversation-open timestamp audit

## Finding: opening an existing conversation rewrites both inbox summaries and their activity timestamps

### Evidence

In `src/MessagesPanel.jsx`, `openPerson(person)` fetches the deterministic conversation document. Whenever it exists, the function creates a batch and unconditionally calls `batch.set()` for both participants' inbox summary documents using `inboxSummary(..., data)`.

The `inboxSummary()` helper copies the conversation's last message and sender but always sets `updatedAt: serverTimestamp()`. The batch therefore rewrites both members' inbox summaries whenever either member opens the conversation, not only when a message is sent.

The Firestore rules allow a conversation participant to create or update both participants' inbox summaries, provided the two-party conversation and block checks pass. The behavior is therefore not prevented by the current rules.

### Impact

Opening a chat can make it appear newly active at the top of the other participant's inbox even though no new message was sent. This can reorder both inboxes and generate unnecessary Firestore writes. It may also mislead members who interpret the inbox timestamp/order as message activity.

The code comment describes this as a lazy migration for older conversations, but the implementation does not first check whether either summary is missing or stale. Consequently, the migration write runs on every open.

### Recommended correction

- Read the current member's inbox summary and determine whether it is missing or genuinely requires migration.
- Avoid writing the other participant's summary merely because this member opened the chat; preserve message activity timestamps.
- If legacy summary repair is required for both participants, write only missing/incomplete summaries and preserve the conversation's actual last-message timestamp rather than using the current open time.
- Consider a trusted migration for legacy summaries if client-side reads/writes cannot safely distinguish ownership and migration state.
- Add tests verifying opening a chat does not change either inbox ordering or timestamps, while sending a message updates both summaries; also test missing legacy summaries and blocked conversations.

### Scope and safety

This is a source/rules review, not a browser reproduction or production-data inspection. This review is documentation-only. No application code, Firestore rules, production data, credentials, billing, IAM, or deployment were changed. No tests were run.
