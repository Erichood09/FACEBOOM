# Moderation queue pagination cursors can be reset by live listeners

## Scope and evidence

Source-level review of `src/ModeratorPanel.jsx` on production `main` (2026-12-06):

- Initial live subscriptions for reports, appeals, and moderation actions each query newest 30 documents.
- Each subscription callback assigns its cursor to the last document in that newest-30 snapshot.
- The corresponding `loadOlderReports`, `loadOlderAppeals`, and `loadOlderHistory` functions advance the same cursor to the last document fetched by the older-page query.
- The live subscriptions remain active while users paginate.

No emulator or browser reproduction was performed.

## Finding

The same cursor state is used for two different purposes: the live head query's page boundary and the older-page pagination position.

After an administrator loads older records, a subsequent live snapshot callback for the newest 30 records unconditionally resets the cursor back to the newest-30 boundary. The next “Load older” request can therefore fetch a page already loaded, rather than continuing from the oldest page currently displayed. The merge logic filters duplicate IDs, so the user may see no obvious error, but pagination can appear to stall or require repeated clicks after queue/history updates.

This pattern exists independently in reports, appeals, and moderation history.

## Impact

- Moderators may need extra clicks to reach older cases after live updates.
- Large queues become harder to review and search consistently.
- The UI can give the impression that no additional older records are being loaded, even though the request is re-reading an already loaded page.
- The current implementation mixes live-head freshness and historical pagination state, making cursor correctness difficult to reason about.

## Recommended fix

Keep separate state for:
1. The newest-30 live subscription boundary (if needed).
2. The historical pagination cursor, which should advance only when an older page successfully loads.

Do not overwrite the historical cursor from the live listener callback once pagination has begun. Alternatively, use a stable paginated query model with a deduplicated document map and explicit oldest-loaded cursor.

When a new head snapshot arrives, merge updates into existing records by document ID without changing the historical cursor. Handle deletion/ordering changes deliberately and avoid losing loaded older pages.

## Regression tests

- Load two historical pages, then receive a new report; next page starts after the oldest loaded report and contains new older IDs.
- Update status on a document in the live head; historical cursor remains unchanged.
- Apply the same tests to appeals and moderation actions.
- Duplicate documents from a race are deduplicated without skipping the next page.
- Empty final page correctly disables “Load older”.
- Live head updates still refresh existing cards without dropping already loaded historical records.

## Safety boundary

Documentation only. No application code, Firestore rules/data, credentials, IAM, billing, or production deployment changed. Fix should be implemented and tested separately before production release.
