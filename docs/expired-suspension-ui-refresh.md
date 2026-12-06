# Expired temporary suspensions can remain visible as restricted in an open session

## Source evidence

Reviewed `src/App.jsx` and `firestore.rules` on `main`:

- The account bootstrap check reads `users/{uid}` and treats a suspension as expired when `suspensionUntil <= Date.now()`.
- The live account-status listener repeats that same check when the user document changes.
- Neither path schedules a check for the future expiry timestamp.
- The listener only runs again when Firestore emits a document change.
- The Firestore `activeMember()` rule correctly allows a suspended account once `suspensionUntil <= request.time`.

## Finding

If a member keeps FACEBOOM open while their temporary suspension reaches its expiry time, the Firestore rules begin allowing active-member operations, but the client-side `accountRestriction` state may remain set to suspended. Because the user document does not change merely because time passes, the listener does not necessarily fire at the expiry boundary. The member can therefore continue seeing the restricted-account screen until a refresh or another user-document update causes the client to recalculate the status.

This is a source-level timing analysis, not a reproduced live-session defect. Server-side Firestore authorization still enforces the expiry timestamp.

## Recommended fix

When the account-status snapshot indicates a future `suspensionUntil`, schedule a client-side recheck for that timestamp (with a safe maximum timeout and cleanup on unmount/user change). Re-read the current user document at the boundary rather than assuming the client timer itself grants access. Also recalculate on tab visibility/resume and keep Firestore rules as the authority.

Do not automatically rewrite the account document from the client just to clear an expired status unless a separate trusted migration/normalization design is approved.

## Regression tests

- A future suspension keeps the restricted screen until its expiry.
- At expiry, the still-open client re-reads status and removes the restricted screen when the record is expired.
- A delayed/background tab rechecks on resume.
- A refreshed page after expiry is unrestricted.
- A later moderator ban or renewed suspension overrides a pending expiry timer.
- Timer/listener cleanup occurs on sign-out and user change.
- Firestore rules continue to deny operations before expiry and allow them after expiry.

## Safety boundary

Documentation only. No application code, Firestore rules/data, credentials, IAM, billing, or production deployment changed.
