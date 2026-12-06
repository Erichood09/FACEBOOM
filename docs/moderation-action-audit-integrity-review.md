# Moderation action and account-state audit integrity review

## Scope and evidence

Reviewed the production `main` versions of:

- `firestore.rules`
- `src/ModeratorPanel.jsx`
- `tests/firestore.rules.test.js`

This is a source-level authorization review. No emulator suite or production operation was run.

## Finding 1: account status can be changed without a matching immutable moderation action

The moderator branch of `match /users/{userId}` permits a moderator to update the protected account-status fields when the changed fields are limited to `accountStatus`, `suspensionUntil`, `moderationReason`, and `moderationUpdatedAt`. The rule does not require a corresponding `moderationActions/{actionId}` record to exist after the write.

The `moderationAccounts/{targetUid}` rule checks that its resulting status and suspension timestamp match the resulting `users/{targetUid}` record. It also does not require a matching moderation action.

The shipped `ModeratorPanel.jsx` normally writes all three records in one batch (user state, moderation account mirror, and append-only action). But Firestore Rules authorize direct client writes, not just the UI. A moderator client can therefore bypass the intended UI batch and change the protected account status without creating the audit record. This creates an audit-integrity gap: the account can be suspended, banned, or reinstated without a durable action explaining who did it and why.

**Recommended correction:** require status-changing writes to be coupled atomically to a matching `moderationActions` record via `existsAfter/getAfter`. Validate the action type, target UID, moderator UID, reason, timestamp, and suspension duration against the resulting user and moderation-account state. Preserve a separate, tightly constrained pathway for warning-only actions that do not change account status.

## Finding 2: immutable action records can be created without a matching state transition

The `moderationActions/{actionId}` create rule validates the moderator, target, action allow-list, reason, timestamp, and optional report/appeal association. It does not require the matching user/account state transition for actions such as `suspend`, `ban`, or `reinstate`.

The normal UI writes state and action records together, but a moderator can directly create a valid-looking action record alone. This can leave the history claiming that a member was suspended, banned, or reinstated when the authoritative `users/{uid}` status was not changed.

**Recommended correction:** for status-changing action types, require `existsAfter/getAfter` to prove the corresponding user and moderation-account state after the batch. Ensure `suspend` has a future suspension timestamp and `ban/reinstate` have the expected null timestamp/status. Warning-only and workflow-history actions should have their own explicit schemas and must not be mistaken for account-state transitions.

## Important distinction: report/appeal workflow actions

Some `moderationActions` entries are workflow events (for example, report review/resolution and appeal review) rather than account status changes. The correction must not force these records to create or mutate account status. Keep their existing report/appeal linkage and append-only protections, and define action-specific required fields rather than a single loose schema.

## Regression tests to add

- Moderator cannot change `users/{uid}.accountStatus` without a matching action record in the same atomic write.
- Moderator cannot update `moderationAccounts/{uid}` to a new status without the matching user state and action record.
- Moderator cannot create a `suspend`, `ban`, or `reinstate` action record without the matching resulting state transition.
- Mismatched target UID, moderator UID, action type, reason, duration, or suspension timestamp is denied.
- A valid atomic suspension, ban, and reinstatement continues to succeed.
- Warning-only actions remain valid without a status transition, but cannot modify account status.
- Report/appeal workflow actions continue to succeed only with their required source record and matching workflow transition.
- Non-moderators cannot write account state or moderation history; action records remain immutable after creation.

## Release boundary

This is documentation only. It does not authorize a Firestore rules change, backend, billing, IAM changes, service-account credentials, secret storage, data migration, or deployment. Those require explicit owner approval and a reviewed rollout plan.

No application code, Firestore rules/data, credentials, IAM, billing, or production deployment was changed by this review.
