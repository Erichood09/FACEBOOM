# Story expiry list-read authorization audit

## Finding

The Story document rules deny direct reads of expired Stories, but the list rule does not check `expiresAt`. The existing rules test explicitly demonstrates the difference: a direct `getDoc()` for an expired public Story fails, while a query scoped by author and Public audience but without an expiry predicate succeeds and returns both the current and expired Story.

This means the database boundary does not consistently enforce the product's 24-hour availability policy. The normal `StoriesTray.jsx` queries include an `expiresAt` lower bound, but a modified client can issue a broader query that satisfies the current list rule and retrieve expired Story document fields, including media URLs and captions, while the documents remain stored.

## Existing controls and limitation

- Direct Story gets require `expiresAt > request.time`.
- Story list authorization checks active membership and audience/relationship access, but not expiry.
- The test named around Story expiry deliberately expects an unfiltered, audience-scoped list query to return the expired document.
- The UI's local expiry filtering and normal query predicates are not a security boundary because clients can change their queries.

## Recommended direction

- Prove whether a list rule can require `resource.data.expiresAt > request.time` when the query includes a sufficiently future expiry lower bound; add emulator tests for both a safe future bound and a client-supplied stale/no bound before changing production rules.
- Account for request-time versus client-clock skew. Do not assume `Timestamp.now()` is later than Firestore's `request.time`; a query threshold must be demonstrably safe or the trusted backend must enforce expiry.
- If Firestore cannot express the required invariant safely, route Story list reads through a trusted endpoint that verifies the Firebase ID token, active-account state, two-way blocks, audience, and expiry before returning bounded results.
- Keep expired media URLs and Story metadata out of list responses even when a client bypasses the normal UI.
- Retain the direct-get expiry check and add regression tests that attempt broad list queries across Public, Friends, and Friends of friends audiences.

## Regression coverage

- An expired Story cannot be returned by any supported list/read path.
- A query with a valid future expiry bound succeeds for eligible unexpired Stories.
- A stale or missing expiry bound is denied rather than returning expired documents.
- Audience restrictions, reciprocal friendship checks, and either-direction block checks remain enforced.
- Expiry boundary behavior is tested around request time, including client/server clock skew.
- Existing active Stories remain discoverable in the normal Story tray.

## Scope and safety

This is a source-level authorization audit, not a rules fix. No Firestore rules, Story documents, media assets, credentials, IAM, billing, or deployment were changed. No tests or emulator experiments were run as part of this audit.
