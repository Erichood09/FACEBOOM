# Saved private appeal notes are not loaded or displayed in the moderator panel

## Scope and evidence

Source-level review of `src/ModeratorPanel.jsx` on production `main`:

- The panel maintains appeal records and a local `notes` draft map.
- `reviewAppeal(appeal, status)` writes optional notes to `moderationAppealNotes/appeal_{appealId}_{status}`.
- The component's only references to `moderationAppealNotes` are these writes. It does not subscribe to, query, or render saved appeal-note records.
- Appeal cards render the appeal reason and a textarea backed by local draft state, not persisted notes.
- Firestore rules allow moderators to read `moderationAppealNotes`.

## Finding

Private appeal notes are persisted but never retrieved or displayed by the moderator UI. After leaving/reloading the panel or switching devices, previously saved decision notes are not visible in the appeal card. This undermines continuity between moderators and can cause repeated or inconsistent review work.

This is a source-level UI finding; no browser reproduction was performed.

## Recommended fix

Add a moderator-only read path for notes associated with loaded appeals. Use bounded queries scoped to the loaded appeal IDs (chunked where needed), sort notes chronologically, and display status, moderator UID, timestamp, and note text beside each appeal.

Do not expose notes in member appeal history. Preserve the existing moderator-only Firestore read rule and immutable write model. Distinguish a failed note read from an appeal that has no notes.

## Regression tests

- A saved note appears after the moderator panel reloads.
- Notes from multiple moderators and review stages display in chronological order.
- Notes for one appeal never appear on another appeal.
- Members cannot read or query private notes.
- Moderators can read notes; updates and deletes remain denied.
- A note-read failure is not displayed as an empty history.

## Safety boundary

Documentation only. No application code, Firestore rules/data, credentials, IAM, billing, or production deployment changed.
