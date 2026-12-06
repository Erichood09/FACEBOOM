# Appeal-note and decision consistency audit

## Scope and evidence

Reviewed current `main`:

- `firestore.rules`, `match /moderationAppealNotes/{noteId}`
- `firestore.rules`, `match /moderationAppeals/{appealId}`
- `src/ModeratorPanel.jsx`, `reviewAppeal(appeal, status)`

This is a source-level rules/UI comparison. No runtime code, rules, records, or production configuration were changed.

## Finding: private appeal notes are not coupled to the appeal transition they describe

The `moderationAppealNotes` create rule verifies that:

- The caller is an active moderator.
- The referenced appeal exists.
- The target UID matches the appeal owner.
- The moderator UID matches the caller.
- The note has a permitted status label (`reviewing`, `accepted`, or `rejected`), non-empty text up to 1,000 characters, server request timestamp, and only approved fields.

However, the rule does not require a matching update to the appeal's status, nor a corresponding `moderationActions` record. A moderator can therefore create an immutable note labelled `accepted` or `rejected` while the appeal remains `open` or `reviewing`.

The UI's normal `reviewAppeal` batch writes the note together with the appeal status update and (for final decisions) an immutable moderation action. But Firestore rules authorize direct client writes independently of that UI workflow. The batch pattern alone does not enforce the relationship.

This can create a misleading internal record even though the note remains unreadable to the appeal owner.

## Recommended correction

1. Couple appeal-note creation to the same atomic state transition and action record, using `existsAfter/getAfter` checks.
2. Validate the note's status against the resulting appeal status and the corresponding immutable moderation action's target UID, moderator UID, appeal ID, action type and request timestamp.
3. If notes are intended to be allowed during review without changing status, define that as a separate explicit note type rather than using a status label that implies a decision.
4. Preserve the moderator-only read rule and immutable update/delete denial.
5. Review existing notes for status labels that disagree with the appeal's current state before relying on them as authoritative case history.

## Regression tests

- Creating an `accepted` note without an accepted appeal transition and matching action is denied.
- Creating a `rejected` note without a rejected appeal transition and matching action is denied.
- Mismatched appeal ID, target UID, moderator UID, action type, or status is denied.
- A valid atomic accepted/rejected transition, action record and note succeeds.
- A reviewing note follows the separately documented review policy and cannot imply a final decision.
- A non-moderator cannot create or read private appeal notes.
- Private notes remain immutable after creation.

## Release boundary

No application code, Firestore rules or records, credentials, IAM, billing, or production deployment was changed. This is a documentation finding only; production rule changes require emulator tests and explicit review.
