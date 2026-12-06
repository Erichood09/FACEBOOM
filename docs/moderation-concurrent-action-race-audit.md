# Concurrent moderator actions can overwrite account state without conflict detection

## Scope and evidence

Source-level review of `src/ModeratorPanel.jsx` and `firestore.rules` on production `main` (2026-12-06):

- `applyAction(report, action, durationHours)` derives the next account status, suspension expiry, warning count, and warning metadata from the component's cached `states[uid]`.
- It then writes the user document, moderation-account mirror, and a new moderation-action record in a Firestore `writeBatch`.
- The function does not re-read the current account state inside a Firestore transaction and does not attach a revision/precondition to the write.
- The `users/{uid}` moderator update rule validates allowed fields and timestamp but does not require that the previous account revision is unchanged.
- The `moderationAccounts/{uid}` rule checks that its resulting status and suspension timestamp match the resulting user document; it does not serialize competing decisions or protect warning-count increments.

No concurrent-modification test or live multi-moderator reproduction was performed.

## Finding

Two moderator sessions can act on the same member using the same cached account state. Both batches may be accepted. The later committed batch overwrites the earlier account status and moderation-account mirror, while both append-only action records remain in history.

For warning actions, two moderators can both read warningCount = N and each write N+1. The audit history then contains two warnings while the account counter increases by only one. For competing suspend/ban/reinstate actions, the final account state is whichever batch commits last, without an explicit conflict or acknowledgement that it superseded another decision.

The local `busy` flag prevents duplicate clicks only within one mounted panel instance; it does not coordinate separate moderators, browser tabs, or sessions.

## Impact

- Warning counts can undercount recorded warning actions.
- A later action can silently replace a newer/earlier account decision.
- Moderation history may show multiple actions without making the final effective decision or supersession relationship clear.
- The issue affects integrity and consistency of moderation records; it is not evidence of a member-facing authorization bypass.

## Recommended fix

Move the state read and decision write into a Firestore transaction or trusted server-side operation that reads the current account state at commit time and serializes updates. For warning counts, use a transactionally validated increment rather than a client-computed cached value.

Add a monotonic moderation revision or decision ID to the user/account state and corresponding action record. Require the action to reference the expected prior revision and ensure the account mirror and immutable action record agree atomically. Define how conflicting decisions are rejected or explicitly supersede prior decisions.

Do not rely on the UI's local busy flag or a client-side preflight read as the concurrency boundary.

## Regression tests

- Two concurrent warning actions from separate moderator contexts both succeed serially and increment the count twice, or one is explicitly rejected and retried; never silently lose an increment.
- Two competing status actions cannot silently overwrite each other without a conflict/supersession record.
- A stale expected revision is rejected.
- A valid transaction updates user state, moderation-account mirror, and immutable action record consistently.
- Failed transactions leave no orphan action record or partial state.
- Nonmoderators and suspended/banned moderators remain denied.

## Safety boundary

Documentation only. No application code, Firestore rules/data, credentials, IAM, billing, or production deployment changed. Any implementation requires separate tests and review before release.
