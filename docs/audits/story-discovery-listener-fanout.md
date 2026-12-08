# Story discovery listener fan-out audit

## Finding

`src/StoriesTray.jsx` first reads the signed-in member's entire `users/{uid}/friends` subcollection with `getDocs()`. It then turns every friend document ID into chunks of 30 and creates two live Story queries for each chunk (one for `Friends` and one for `Friends of friends`), in addition to the Public and own-Story listeners.

The number of friend IDs read, query chunks, and live listeners therefore grows with the member's friend count. The per-query `limit(40)` bounds the number of Story documents returned by an individual listener, but it does not bound the number of friend documents fetched or the total number of listeners created. A large friend list can cause a large initial read and a high listener count for one mounted Story tray.

## Authorization and correctness constraints

The current implementation also filters blocked friend IDs on the client before building queries, and the Firestore Story list rules apply audience/relationship checks per returned Story. Any redesign must preserve the server-side audience rules and two-way block privacy; a client-only filter is not an authorization boundary. The query fan-out is also needed to discover friends-only and friends-of-friends Stories, so simply dropping friend chunks would silently omit eligible Stories.

## Recommended direction

- Move friend/friends-of-friends Story discovery behind a trusted, bounded query service or a denormalized membership index designed for Firestore's query limits.
- Derive the viewer UID from a verified Firebase ID token; recheck active-account status, two-way blocks, Story audience, and expiry on the trusted side.
- Return a bounded, cursor-paginated Story feed rather than creating two client listeners per friend-ID chunk.
- Define a stable ordering and cursor contract so new Stories do not cause duplicates or omissions across pages.
- Keep the Public and own-Story paths appropriately scoped, and preserve live freshness with a bounded update mechanism rather than an unbounded number of listeners.
- Instrument query count, document reads, latency, and pagination behavior before and after migration.

## Regression and performance coverage

- Listener count remains bounded as friend count increases.
- Members with more than 30, 60, and several hundred friends can discover all eligible Stories through pagination without missing audience categories.
- Public, own, Friends, and Friends of friends visibility remains correct.
- Either-direction blocks, inactive accounts, expired Stories, and deleted friendships are enforced by the trusted read boundary, not client filtering.
- Cursor pagination remains stable as new Stories arrive and as friendships or block relationships change.
- Listener cleanup and stale-result cancellation occur when the signed-in account or block state changes.

## Scope and safety

This is a source-level scalability and authorization-boundary audit, not a load test or fix. No application code, Firestore rules/data, friendship records, credentials, IAM, billing, or deployment were changed. No automated tests or production measurements were run.
