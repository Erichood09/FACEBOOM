# Reopened appeals reuse immutable audit document IDs and can become impossible to decide twice

## Scope and evidence

Source-level review of `src/ModeratorPanel.jsx` and `firestore.rules` on production `main` (2026-12-06):

- `reviewAppeal(appeal, status)` writes final decision actions to deterministic IDs: `appeal_{appealId}_accepted` or `appeal_{appealId}_rejected`.
- The same function writes private appeal notes to deterministic IDs: `appeal_{appealId}_{status}`.
- The appeal rules allow an appeal to move from `open` or `reviewing` to `accepted` or `rejected`, and also permit reopening a `resolved` appeal to `open` through a separate audited workflow.
- The moderation-action collection is append-only (create allowed, update/delete denied); private appeal notes are also create-only and immutable.
- After a decision, the appeal can therefore be reopened, but its next same-status decision attempts to write the same existing action/note document IDs.

No emulator reproduction was performed.

## Finding

The workflow allows an appeal to be reopened after a final decision, but the deterministic IDs for final decision actions and notes are not unique per decision cycle.

For example:
1. An appeal is rejected, creating `appeal_{id}_rejected`.
2. A moderator reopens the appeal.
3. A later review rejects it again.
4. `batch.set()` targets the existing action ID (and, if a note is entered, the existing note ID). Firestore treats this as an update to an existing document, but the rules deny updates to immutable moderation actions and appeal notes.

The entire batch can fail, preventing the appeal's new status transition. The same issue applies to accepting an appeal a second time after reopening, and to repeating a review-start action because its ID is also deterministic.

## Impact

- A reopened appeal may be permanently stuck in open/reviewing after a repeat decision attempt.
- A moderator may see only the generic “Unable to save the appeal decision” message.
- Repeated decisions cannot be represented as separate immutable events.
- If the UI offers a note field, attempting to save a second note for the same appeal/status can independently cause the same batch failure.

## Recommended fix

Give every appeal workflow event a unique immutable action ID (generated once per decision attempt and retained for retry/idempotency), and include a monotonically increasing appeal revision or decision-cycle identifier. Link the appeal status update and corresponding action to that exact event atomically.

For private notes, use unique note IDs or a deliberately versioned note model; never overwrite immutable notes. Ensure retries of the same request are idempotent without colliding with a later decision cycle.

Keep the rule that action and note history cannot be modified or deleted.

## Regression tests

- Reject an appeal, reopen it, then reject it again; both immutable actions exist and the final transition succeeds.
- Accept, reopen, and accept again; no deterministic-ID collision.
- Repeat review-start after reopening; each cycle has a distinct event.
- Add private notes in two separate decision cycles; both remain moderator-only and immutable.
- Retrying the same event ID is handled safely and cannot rewrite a prior event.
- A failed batch leaves appeal status and audit history unchanged.

## Safety boundary

Documentation only. No application code, Firestore rules/data, credentials, IAM, billing, or production deployment changed. Implement and validate separately before release.
