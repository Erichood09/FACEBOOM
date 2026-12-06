# Legacy appeal-note clearing is not coupled to preservation in the private note collection

## Scope and evidence

Source-level review of production `main`:

- `firestore.rules` permits a moderator to update a `moderationAppeals/{appealId}` document by changing only `moderatorNote`, provided the new value is `null`.
- That rule branch does not require a corresponding `moderationAppealNotes/{noteId}` record to exist after the update.
- `tests/firestore.rules.test.js` contains a test that seeds a legacy appeal with a non-null private `moderatorNote`, verifies the member cannot read it, then directly sets the field to `null` and expects success. The test does not first copy the note into the private notes collection.
- The moderator panel source reviewed keeps legacy notes intact during queue loading; no automatic migration was observed there.

## Finding

The current rules allow the legacy private note to be erased from the appeal document without proving that its content has been preserved in the moderator-only `moderationAppealNotes` collection.

This creates a one-way data-loss path: a moderator can make the appeal member-readable by nulling the field, but the original note is lost unless it was separately copied first. The current rules do not enforce that ordering or linkage, and the existing test codifies clearing without preservation.

## Recommended fix

Use a controlled, auditable migration rather than a standalone nulling permission:

1. Inventory legacy appeal documents with non-null `moderatorNote` and record their document IDs without exposing note content to members.
2. Copy each note into a moderator-only immutable note record, preserving original author/time only where those values are verifiable; otherwise record migration provenance and the migration actor/time.
3. Verify the private copy exists and matches the source before clearing the legacy field.
4. Change the rule so nulling is permitted only when a valid private note preservation record is present and linked to that appeal, or perform the migration through a trusted controlled process.
5. Update the emulator test to require preservation before nulling and verify members remain unable to read the private copy.

Do not bulk-clear legacy notes or infer missing authorship/timestamps.

## Regression tests

- Clearing a non-null legacy note without a private preserved copy is denied.
- A correctly linked immutable moderator-only copy permits the approved migration.
- A mismatched appeal ID/target or malformed copy is denied.
- Members cannot read the preserved note before or after the appeal becomes member-readable.
- Private copies cannot be modified or deleted.
- Migration failure leaves the original legacy note intact.

## Safety boundary

Documentation only. No application code, Firestore rules/data, credentials, IAM, billing, or production deployment changed.
