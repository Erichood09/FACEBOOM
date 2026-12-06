# Saved private appeal notes are not loaded or displayed in the moderator panel

## Scope and evidence

Source-level review of `src/ModeratorPanel.jsx` on production `main`:

- The panel's state includes appeal records and a local `notes` draft map.
- `reviewAppeal(appeal, status)` writes an optional note to `moderationAppealNotes/appeal_{appealId}_{status}`.
- The component's only references to `moderationAppealNotes` are these writes. Unlike report case notes, it does not subscribe to, query, or render saved appeal-note records.
- The appeal card renders the appeal reason and a textarea whose value comes from the local `notes` state. It does not show previously persisted private notes.
- Firestore rules intentionally allow only moderators to read `moderationAppealNotes`, so a moderator-authenticated read path is available.

## Finding

Private appeal notes are persisted but are not retrieved or displayed by the moderator UI. After a moderator leaves the panel, reloads, or signs in on another device, the previously saved decision notes are not visible in the appeal card. This removes the practical benefit of keeping private decision context for later moderators and can lead to duplicate or inconsistent review work.

This is a source-level UI finding; no browser reproduction was performed.

## Recommended fix

Add a moderator-only read path for appeal notes and display notes alongside the corresponding appeal. Prefer a bounded query scoped to the appeal IDs currently loaded (chunked if needed), matching the existing report case-note loading pattern. Sort notes chronologically and show status, moderator UID, timestamp, and note text.

Do not expose these records in member appeal history. Keep the existing moderator-only Firestore read rule and immutable write model. Ensure loading errors are visible to moderators rather than silently presenting an empty history.

## Regression tests

- A saved appeal note appears after the appeal panel reloads.
- Notes from multiple moderators and review stages are displayed in chronological order.
- Notes for one appeal are never shown on another appeal.
- Members cannot read notes or query the collection.
- Moderators can read notes; updates and deletes remain denied.
- A failed note read is distinguishable from an appeal with no notes.

## Safety boundary

Documentation only. No application code, Firestore rules/data, credentials, IAM, billing, or production deployment changed.
