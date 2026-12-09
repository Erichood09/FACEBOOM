# Story reaction listener volume audit

## Finding

`src/StoriesTray.jsx` attaches an unbounded `onSnapshot()` listener to the entire `stories/{storyId}/reactions` subcollection whenever a Story is opened. The callback copies every reaction document into client state. The UI then uses that full collection only to determine the signed-in member's own reaction and aggregate emoji counts; it does not render a paginated list of individual reactors.

The number of reaction documents is not bounded by the Story's audience size or by a query limit. As a Story becomes popular, opening it can download and continuously listen to every reaction document, even though the interface only needs aggregate counts and the current member's reaction. This can increase initial reads, ongoing listener traffic, memory use, and latency.

This is a scalability finding distinct from the block-privacy reaction-author disclosure already documented elsewhere: it concerns unbounded subscription volume and the fact that the UI consumes aggregates rather than individual reaction records.

## Recommended direction

- Move reaction counts to trusted, transactionally maintained aggregate fields or a dedicated aggregate document, with strict validation and reconciliation.
- Read the current member's own reaction by exact document path rather than downloading every member's reaction.
- If aggregate counters are not introduced immediately, use a bounded server-side aggregation/read endpoint; do not silently cap the client query because that would produce incorrect counts.
- Keep block/audience/expiry authorization in the trusted read path and avoid exposing reactor identities when the UI does not need them.
- Ensure reaction add, change, remove, and duplicate retries update aggregates idempotently.

## Regression and performance coverage

- Opening a Story reads only the current member's reaction plus bounded aggregate data, not every reactor document.
- Counts remain correct for add, emoji change, remove, concurrent reactions, and retry after transient failure.
- Reconciliation detects and repairs aggregate drift without exposing individual reactor records.
- Blocked members and expired/inaccessible Stories cannot affect or expose protected reaction data.
- Listener cleanup occurs when the viewer changes Story, closes, signs out, or switches accounts.

## Scope and safety

This is a source-level scalability audit, not a load test or fix. No reaction documents, counters, rules, application code, credentials, billing, IAM, or deployment were changed. No automated tests or production measurements were run.

## Additional finding: post-like listeners are also unbounded

The same scalability pattern exists in `src/App.jsx` for post likes. For every observed feed post, the app subscribes with `onSnapshot(collection(db, 'posts', postId, 'likes'))` and reads every like document to derive the total count, the signed-in member's reaction, and per-emoji counts. The listener has no `limit()`, and the number of simultaneous listeners grows with the number of observed feed posts.

This creates potentially large initial reads and continuous listener traffic on a busy feed. Unlike comments, which use a bounded live window with cursor pagination, likes are downloaded as a complete subcollection even though the UI needs summary values rather than a full reactor list.

### Recommended direction

- Do not add an arbitrary query limit while continuing to display the result as an exact total; that would silently undercount likes and emoji totals.
- Prefer trusted, idempotent aggregate counters for total likes and each supported reaction, with the current member's reaction fetched from their exact like document path.
- If a trusted aggregate service is not available, document the accuracy/refresh trade-off before changing the UI; do not pretend a bounded sample is a complete count.
- Apply the same block-privacy policy to aggregate semantics so counts do not reveal activity that the product intends to hide.

### Additional regression coverage

- A feed with many popular posts does not create an unbounded full-subcollection listener for every post.
- Total and per-reaction counts remain exact after create, reaction change, delete, concurrent updates, and retry.
- The signed-in member's reaction remains accurate even when their like document is outside any bounded recent-activity window.
