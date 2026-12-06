# Moderator report listener can apply stale snapshots out of order

## Scope and evidence

Source-level review of `src/ModeratorPanel.jsx` on production `main` (2026-12-06):

- The reports `onSnapshot` callback is declared `async`.
- For each snapshot, it awaits `Promise.all` of separate `getDoc(moderationAccounts/{uid})` reads for the reported members.
- Only after those reads finish does it merge the snapshot's report documents into React state.
- There is no snapshot generation, sequence number, or version check before applying the asynchronous result.
- The callback can be invoked again while an earlier invocation is still awaiting those account reads.

No browser reproduction or automated race test was performed.

## Finding

Two report snapshots can be processed concurrently. If an earlier callback is delayed while fetching moderation-account records, a later snapshot can finish first and update the queue with newer report status/content. When the earlier callback eventually finishes, it can then merge its older report data over the newer records because the merge places the callback's `items` first.

For the same report IDs, the older snapshot therefore wins in React state even though Firestore has already delivered a newer snapshot. The account-state reads are also applied without checking whether they still correspond to the latest report snapshot.

This is a separate issue from the pagination-cursor reset: it can make a moderator see stale report status or details until another snapshot refreshes the record.

## Impact

- A report recently moved to reviewing/resolved/dismissed may temporarily display its previous status.
- Moderators may make a decision using stale queue information.
- The visible result depends on network timing and the number/latency of moderation-account reads.
- The issue is limited to the client queue's state application; this review does not establish any Firestore authorization bypass.

## Recommended fix

Use a monotonically increasing snapshot generation (or equivalent cancellation/version guard) for the report listener. Capture the generation when each callback starts and, after all awaited reads complete, apply state only if it is still the latest generation and the component remains mounted.

Prefer deriving report-card account state from a separate listener/cache keyed by UID, so the report snapshot callback does not need to delay applying report updates on unrelated reads. Ensure older asynchronous work cannot overwrite newer state.

## Regression tests

- Delay account-state reads for snapshot A, deliver snapshot B, resolve B first and A last; state must remain equal to B.
- Update one report status while a prior callback is pending; stale callback must not revert it.
- Deliver snapshots with overlapping and non-overlapping report IDs; latest data wins and older loaded pages remain present.
- Unmount the panel while account reads are pending; no state update occurs after unmount.
- Account lookup failure must not prevent the latest report snapshot from being applied.

## Safety boundary

Documentation only. No application code, Firestore rules/data, credentials, IAM, billing, or production deployment changed. Implement and test any fix separately before production release.
