# Reporter visibility of moderator-only report notes

## Scope and evidence

Reviewed the production `main` Firestore rules and moderator UI:

- `firestore.rules`, `match /reports/{reportId}`
- `firestore.rules`, `match /moderationCaseNotes/{noteId}`
- `src/ModeratorPanel.jsx`

This is a source-level data-access review. No production data or rules were changed.

## Finding: the report document is readable by its reporter, but its schema permits a moderatorNote field

The report read rule permits either the report's owner (`reporterId == request.auth.uid`) or a moderator to read the entire report document.

The moderator-only update rule explicitly permits changes to `moderatorNote` (up to 1,000 characters), alongside status, resolvedAt, and auditId. Firestore document reads return the whole document; rules cannot hide an individual field from the reporter.

Therefore, if a moderator writes `moderatorNote` onto a report document, the reporting member can read that field directly from Firestore, even though the moderator UI may intend the note to be internal. The rules also permit existing report documents containing that field to be read by their reporter.

This is distinct from `moderationCaseNotes`, which has a separate moderator-only read rule and is the appropriate collection for private case notes. The current `ModeratorPanel.jsx` saves private notes into that separate collection.

## Recommended correction

1. Remove `moderatorNote` from the set of fields a report document can be updated with.
2. Keep internal notes exclusively in `moderationCaseNotes`, whose read rule remains moderator-only.
3. Inventory existing report documents for a `moderatorNote` field. Do not assume there are none.
4. If legacy values exist, migrate them using a trusted, auditable process into the private notes collection, preserving author and timestamp only when those values are verifiable. Do not expose or discard legacy notes during migration.
5. After verified migration, remove the legacy field from report documents through a controlled migration.
6. Add emulator tests proving the reporter cannot read private case notes and that a moderator cannot add `moderatorNote` to a reporter-readable report.

## Regression tests to add

- Reporter can read their own report's ordinary status and report fields.
- Reporter cannot read any `moderationCaseNotes` document, including a note tied to their own report.
- Moderator can create and read private case notes; non-moderators cannot.
- Updating a report with `moderatorNote` is denied.
- Status transitions and matching append-only moderation action records continue to work without a `moderatorNote` field.
- Legacy report documents with a `moderatorNote` are inventoried and migrated before any destructive field removal.

## Release boundary

This finding does not authorize changing production rules or migrating production records. First establish whether legacy report notes exist, preserve them safely, then make the rules change with emulator coverage and a reviewed deployment. No application code, Firestore rules/data, credentials, IAM, billing, or production deployment was changed by this audit.

## Additional test-suite confirmation

The current `tests/firestore.rules.test.js` report-access test explicitly expects a moderator batch that writes `moderatorNote: 'Reviewed'` onto a reporter-readable report document to succeed when paired with its audit action. This confirms the field is not merely an unused allowance in the rules: the existing regression suite actively preserves that behavior. The correction must update this test to reject the field while retaining the valid audited status transition without it.

The adjacent private-case-note test already verifies that reporters and reported members cannot read `moderationCaseNotes` documents. That is a useful existing protection to preserve.
