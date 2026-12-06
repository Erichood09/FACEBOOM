# Member appeal submission abuse-control audit

## Scope

Reviewed the current `main` implementations:

- `src/App.jsx`, `submitAppeal`
- `firestore.rules`, `match /moderationAppeals/{appealId}`
- Moderator appeal queue pagination in `src/ModeratorPanel.jsx`

This is a source-level audit only. No runtime code, rules, records, credentials, or production configuration were changed.

## Finding: appeal creation has no per-member quota, cooldown, or duplicate-open guard

The member UI's `appealBusy` flag prevents repeated submissions only while one request is in flight in that component instance. It is not a durable abuse-control boundary.

The Firestore create rule requires the caller to own the appeal, have a suspended or banned account, provide a 10–2,000 character reason, set status to `open`, use the server request timestamp, and initialize `moderatorNote` to null. It does not limit the number or frequency of appeal documents per UID, or prevent multiple open appeals for the same account.

Because the UI uses `addDoc` with a new document ID for each submission, a caller can submit repeated or concurrent appeals through multiple sessions or direct client requests. The moderator queue initially loads 30 records and pages older records, so pagination bounds each read but does not prevent queue flooding or duplicate work.

## Recommended controls

1. Define policy for one active appeal per account, plus a reasonable resubmission cooldown and/or rolling quota.
2. Enforce the policy at a trusted server endpoint or with a carefully designed atomic Firestore claim/quota document. A client-side preflight check or local disabled button is insufficient.
3. Use idempotency so network retries do not create duplicate appeal records.
4. Preserve the existing ownership, account-status, reason-length, server-timestamp and private-note constraints.
5. Keep member reads limited to their own safe appeal history; do not expose moderator notes or other members' submissions.
6. Define how a new appeal is handled after rejection, acceptance, reinstatement, or a later new suspension.

## Regression tests

- A single eligible member can submit a valid appeal.
- A second active appeal is denied when policy allows only one.
- Repeated submissions within the cooldown/quota are denied.
- Concurrent requests cannot exceed the quota.
- Idempotent retry returns the original result rather than creating another appeal.
- A different eligible member has an independent quota.
- Active members cannot submit appeals if policy continues to reserve appeals for restricted accounts.
- Suspended/banned members can still submit within policy.
- Member reads remain owner-scoped and private moderator notes remain inaccessible.

## Release boundary

This finding does not authorize a production rules change or paid backend. A robust rate limit may require a trusted endpoint and operational controls. No application code, Firestore rules/data, credentials, IAM, billing, or deployment was changed.
