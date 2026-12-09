# Story expiry live UI and database-boundary audit

**Reviewed:** 2026-12-09  
**Scope:** Source review of `src/StoriesTray.jsx` and the Story rules in `firestore.rules`.

## UI expiry behavior: implemented

The Story tray now schedules a local timeout for the earliest expiry among its loaded Stories. When that boundary is reached, it removes expired Stories from local state and closes the viewer if the selected Story has expired. If earlier Stories expire before the selected one, it adjusts the selected index so the viewer does not point at the wrong item. The timeout is recalculated when the loaded Stories or selection changes and is cleaned up when the effect is replaced or the component unmounts.

The Story snapshot handler also filters expired records when publishing a refreshed snapshot, and notification deep links check expiry before opening a Story.

This resolves the previously documented stale-UI issue where a Story could remain in an already-open tray solely because no Firestore snapshot event occurred at its expiry time.

## Database list-read expiry: still unresolved

The Firestore rules reject direct Story document reads when `expiresAt <= request.time`. However, the Story `allow list` rule cannot currently enforce that same expiry predicate for collection queries. The client Story queries include `expiresAt > Timestamp.now()`, and the local timer removes expired Stories from the UI, but neither is a substitute for database-side enforcement against a modified or direct collection query.

The earlier attempt to add `expiresAt > request.time` to the list rule caused ordinary Story list queries to fail in the Firestore emulator. Do not reintroduce that exact rule condition without a different query/data-model strategy and passing emulator tests.

## Recommended next step

Treat UI expiry and database authorization as two separate requirements:

1. Keep the local expiry timer and add/retain deterministic tests for earliest-expiry scheduling, selected-Story closure, index adjustment, snapshot refresh, and cleanup.
2. Design a trusted Story-read boundary or a compatible data model that prevents clients from retrieving expired Story records directly.
3. Test both ordinary supported Story queries and adversarial direct-list attempts before tightening production rules.

## Scope and safeguards

This is a source-level audit, not a full timed browser reproduction. No application code, Firestore rules, production data, credentials, billing, IAM, or deployment were changed by this audit update. The UI expiry behavior is present in source; the database list-read expiry gap remains open.
