# Stale appeal decisions can override newer moderation actions

## Scope and evidence

Source reviewed on 2026-12-06 on the production `main` branch:

- `src/ModeratorPanel.jsx`, `reviewAppeal(appeal, status)`.
- `firestore.rules`, `/moderationAppeals/{appealId}` update rule.
- `firestore.rules`, `/moderationActions/{actionId}` create rule.
- `src/App.jsx`, restricted-account appeal submission and appeal-history loading.

This is a source-level finding. No emulator exploit test or production data inspection was performed.

## Finding

An appeal can remain in `open` or `reviewing` while the member's account receives a later moderation action. The moderator UI can subsequently accept that still-open appeal.

The acceptance path in `reviewAppeal` unconditionally batches:

1. The appeal status change to `accepted`.
2. The member's `users/{uid}` account status to `active`, with `suspensionUntil: null`.
3. The `moderationAccounts/{uid}` mirror to `active`.
4. A `reinstate` moderation action linked to the appeal.

The Firestore appeal update rule checks that the appeal itself is currently `open` or `reviewing`, and that the matching appeal action is created. It does not bind the appeal to the moderation decision/restriction that existed when the appeal was submitted, nor require that the current account restriction still matches that appealed decision.

Consequently, an old unresolved appeal can potentially reinstate a member after a newer warning/suspension/ban decision has superseded the original restriction. This is distinct from duplicate appeal submissions: it is a stale-decision and ordering problem.

## Impact

- A moderator acting on an old queue item may unintentionally reverse a newer enforcement decision.
- The audit trail can be internally consistent at the appeal level while failing to represent the current enforcement decision that should govern the account.
- Multiple open appeals for one member increase the chance of stale decisions being applied out of order.

## Recommended invariant

Bind each appeal to the exact restriction it challenges. At submission, capture a stable moderation decision identifier or monotonically increasing account moderation revision. On review/acceptance, require that the challenged decision is still the current decision.

For acceptance, enforce atomically that:

- The appeal is still eligible and unresolved.
- Its challenged decision ID/revision equals the current account decision ID/revision.
- No later enforcement decision superseded it.
- The account-state transition, moderation-account mirror, appeal status, and immutable action record all refer to the same appeal and decision revision.

If the appeal is stale, reject the acceptance transition with a clear moderator-facing explanation and require a fresh appeal against the current decision. Do not silently reinstate.

Avoid relying on timestamps alone as the ordering authority. Use a stable decision ID or monotonic revision written atomically with each enforcement decision. Preserve existing legacy appeals through a documented migration/compatibility policy; do not silently treat missing legacy identifiers as current.

## Required regression tests

1. Appeal against restriction A remains open; later decision B suspends or bans the member; accepting appeal A is denied.
2. Appeal against current decision B can be accepted and atomically reinstates the member.
3. Two open appeals against the same restriction cannot both produce independent successful reinstatements or contradictory outcomes.
4. A stale appeal may be reviewed/rejected according to policy, but cannot clear a newer restriction.
5. A moderator cannot forge or substitute another decision ID/revision in the appeal or action record.
6. Concurrent acceptance and newer enforcement writes resolve atomically: either acceptance wins first and the later enforcement remains effective, or the newer enforcement wins and stale acceptance is denied.
7. Legacy appeals without a decision identifier follow an explicit safe policy and cannot bypass the current-decision check.
8. Existing appeal note privacy, immutable audit history, and moderator authorization tests continue to pass.

## Safety boundary

This review is documentation only. It does not change application code, Firestore rules/data, moderator claims, credentials, IAM, billing, or production deployment. Any remediation requires emulator tests, a legacy-data migration plan, and explicit owner approval before production changes.
