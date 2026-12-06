# Friends feed listener fan-out audit

## Finding

`src/App.jsx` loads the signed-in member's entire `users/{uid}/friends` subcollection with `getDocs()`, then constructs one live posts query for each friend whose posts are eligible for the Friends/Friends of friends feed. Each query is limited to 60 posts, but the number of queries and live listeners grows linearly with the member's friend count.

A member with a large friend list can therefore create a large number of simultaneous Firestore listeners at feed startup and whenever the block list changes. Each listener can deliver an initial snapshot and ongoing updates. The per-query limit does not cap the aggregate number of documents/listeners across all friends.

This is separate from comment-history pagination and the block-privacy read-path findings: it concerns the number of per-friend feed subscriptions created for a single viewer.

## Recommended direction

- Measure query/listener count and initial document volume at realistic friend-list sizes before choosing a replacement.
- Prefer a bounded, server-mediated or materialized feed read model that applies audience and two-way block checks before returning posts.
- If retaining client-side queries temporarily, introduce a deliberate fan-out ceiling and an explicit, tested strategy for friends beyond that ceiling; do not silently omit eligible friends.
- Keep public and own-post sources independent where useful, but avoid one live listener per friend at scale.
- Ensure block/unfriend changes invalidate or remove previously delivered posts and listeners without leaving stale feed entries.

## Regression and performance coverage

- Instrument listener count and initial document reads for accounts with small, medium, and large friend lists.
- Verify eligible friends' posts remain discoverable when the friend count exceeds any temporary client-side cap.
- Verify blocked and non-friend authors remain excluded by the authoritative read path, not merely hidden after download.
- Verify subscriptions are fully cleaned up on sign-out, account switch, and block/friend-list changes.
- Compare feed startup latency and ongoing read volume before and after any implementation.

## Scope and safety

This is a source-level scalability audit and recommendation, not a load test or fix. No application code, Firestore rules, data, credentials, billing, IAM, or deployment were changed. No automated tests or production measurements were run.