# Moderation report-abuse and submission-integrity audit

## Scope and evidence

Reviewed the production `main` versions of:

- `src/SafetyActions.jsx`
- `src/ModeratorPanel.jsx`
- `firestore.rules`, especially `match /reports/{reportId}`

This is a source-level audit. No abuse simulation, deployed rules test, or production change was performed.

## Finding: report creation has no visible per-member rate limit or duplicate suppression

The report form's `submitReport` handler calls `addDoc(collection(db, 'reports'), ...)` for every submission. Its `busy` state prevents repeated clicks only while that one component instance is awaiting the current request. It is local UI state, not an authorization or abuse-control boundary.

The Firestore `reports` create rule validates the authenticated reporter, target/content relationship, allowed content type and reason, details length, initial status, timestamp, and allowed fields. It does not impose a per-reporter quota, cooldown, or uniqueness condition for a reporter/content pair.

Consequences:

1. A signed-in active member can submit repeated reports for the same target/content, each with a new auto-generated document ID.
2. A script or multiple sessions can submit reports concurrently; the local `busy` flag does not constrain them.
3. Repeated submissions can inflate the moderator queue, bury distinct safety cases, and consume moderator review time.
4. The existing 30-report initial queue page and pagination limit bound each read, not the total number of reports a member can create.

This is an abuse-resistance gap, not proof that abuse has occurred.

## Existing safeguards that do work

- The report must be created by the authenticated reporter.
- The referenced content/target relationship is checked for supported content types.
- Self-reporting is rejected by the target check.
- Reason and content type are allow-listed.
- Additional details are limited to 1,000 characters.
- New reports must start as `open` and use the server request timestamp.
- Reports cannot be deleted by clients.
- Moderator status changes are constrained and tied to a corresponding moderation-action record.

These checks should be preserved.

## Recommended correction

Do not rely on a disabled submit button, a client-side timer, or a client-generated duplicate key as the enforcement boundary.

Preferred design: submit reports through a narrow trusted endpoint that verifies the Firebase ID token and current account status, validates the referenced content again, and atomically enforces:
- a per-reporter rate limit/cooldown;
- duplicate suppression for the same reporter, content item, and active report window;
- a bounded maximum number of reports per time window;
- an idempotency key so retries do not create duplicate queue items.

The endpoint should return a safe existing-report result when a duplicate is suppressed. It should not expose another reporter's report or private notes. Keep the current Firestore read privacy and moderator-only status workflow.

A Firestore-only alternative is possible only if the quota/claim write and report creation are coupled atomically and the rules validate the resulting state. A naïve client-writable counter or separate preflight read is bypassable. Any such design needs adversarial tests for concurrent batches and multiple sessions before adoption.

## Regression and abuse tests to add

- Same member submits the same content repeatedly within the duplicate window: only one active report is created.
- Same member submits reports for distinct items within the allowed quota: accepted.
- Member exceeds the configured quota: denied without creating a report.
- Concurrent submissions from two sessions cannot exceed the quota.
- Retrying the same idempotency key returns the original result, not a second report.
- A different member can independently report the same content.
- A report can be submitted again after the configured duplicate window, if policy permits.
- Suspended/banned accounts cannot submit reports if the chosen endpoint's current-account-status policy denies them.
- Valid reports retain existing target/content binding, field validation, reporter privacy, and moderator workflow.
- Failed quota/audit persistence fails closed and does not create an untracked report.

## Release boundary

This finding does not authorize adding a backend, enabling billing, creating service-account credentials, changing IAM, storing secrets, or changing production Firestore rules. Those require explicit owner approval and a reviewed deployment plan.

No application code, Firestore rules/data, credentials, IAM, billing, or production deployment was changed by this audit.
