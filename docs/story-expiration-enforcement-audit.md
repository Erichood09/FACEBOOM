# Story expiration enforcement audit

## Finding

`src/StoriesTray.jsx` filters expired stories from its in-memory tray when a query snapshot arrives. The story viewer's normal click path does not independently check `expiresAt`; only notification-driven opening checks it in the client.

More importantly, `firestore.rules` `canViewStory()` checks block status and audience, but not `expiresAt`. Both the Story `get` and `list` rules call that helper without an expiry condition. The create rule requires a future expiry, and reaction/report rules separately check expiry, but those checks do not prevent reading the Story document itself after expiry.

Consequently, the 24-hour expiry currently behaves primarily as a client-side display filter, not an enforced read-access boundary. A member who can still satisfy the audience/block conditions may continue to read an expired Story document directly or through a permitted query. The current client also does not establish a server-side deletion schedule in the reviewed path, so the document and its media URL may remain stored.

## Recommended direction

- Add `expiresAt is timestamp && expiresAt > request.time` to the shared Story read authorization path used by both `get` and `list`.
- Update every Story query to include a compatible expiry filter and required indexes; verify Firestore query/rule compatibility rather than relying on client-side filtering.
- Add an authoritative cleanup mechanism for expired Story documents and nested reactions, with retryable bounded processing.
- Treat Cloudinary media deletion as a separate trusted cleanup operation; deleting a Firestore Story document alone does not delete the uploaded asset.
- Ensure notification deep links and an already-open Story viewer close or refresh when the Story expires.

## Regression coverage

- Direct Story get is denied immediately after `expiresAt` in both public and friend-audience cases.
- Story list queries cannot return expired documents.
- Own-story reads also follow the documented expiry policy.
- An already-open Story is removed/closed at expiry without waiting for another Firestore snapshot.
- Expired Story cleanup removes nested reactions safely and queues media cleanup without deleting assets still referenced elsewhere.
- Block and audience checks continue to apply before and after expiry.

## Scope and safety

This is a source/rules audit and recommendation, not a fix or production verification. No rules, application code, Story records, reactions, Cloudinary assets, credentials, billing, IAM, or deployment were changed. No automated tests were run.