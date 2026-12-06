# Enforcement actions can be applied from closed reports

## Scope and evidence

Source-level review of production `main` on 2026-12-06:

- `src/ModeratorPanel.jsx`: report rendering and `applyAction(report, action, durationHours)`.
- `firestore.rules`: `/moderationActions/{actionId}` creation and `/reports/{reportId}` update rules.

No emulator test or production data inspection was performed.

## Finding

The moderator queue renders warning, suspension, ban, and reinstate controls for every report with a target UID, regardless of the report's current status. `applyAction` validates the target, reason, and self-target restriction, but does not require the report to be open or under review.

The rules for creating a moderation action validate the moderator, target, action type, reason, and optional report linkage. When a report ID is supplied, the rule verifies that the report exists and that its target UID matches. It does not require the linked report to be `open` or `reviewing`, nor does it require the report to be reopened atomically before enforcement.

Therefore a moderator can apply an account action directly from a report already marked `resolved` or `dismissed`, leaving the case closed while using it as the apparent basis for a new enforcement action.

## Impact

This weakens case workflow integrity and can make the audit trail misleading: the report appears closed, but a new sanction is later attributed to it without an explicit reopening or fresh review. It also makes accidental enforcement from an old dismissed case easier.

This is not a claim that moderators are unable to act on independently obtained evidence. The issue is that the system does not make the case state and enforcement rationale explicit or consistent.

## Recommended invariant

Choose and enforce one policy:

1. Require an enforcement action linked to a report to reference a report in `open` or `reviewing` state; or
2. Permit enforcement from a closed report only when the same atomic batch explicitly reopens it, records the reopening action, and transitions it into review before the enforcement action is recorded.

For actions based on evidence outside the report, require a distinct documented case/source reference rather than silently reusing a closed report.

The UI should disable enforcement controls for closed reports unless the moderator explicitly reopens the case. The server-side rules remain authoritative; UI disabling alone is insufficient.

## Regression tests

- Warning/suspend/ban linked to an open or reviewing report follows the chosen policy.
- Enforcement linked to resolved/dismissed report without reopening is denied.
- Atomic reopen + review + enforcement succeeds only if explicitly supported by policy and all records match.
- A mismatched report target or forged report ID remains denied.
- Enforcement without a report reference follows a separate explicit case policy.
- Closed reports remain immutable except for the defined audited reopen transition.
- Existing moderation-action immutability and self-target protections continue to pass.

## Safety boundary

Documentation only. No runtime code, Firestore rules/data, credentials, moderator claims, IAM, billing, or production deployment changed. Remediation requires policy confirmation, emulator tests, and explicit owner approval before production changes.
