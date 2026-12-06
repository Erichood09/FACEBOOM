# Public Story tray ordering audit

## Finding: the public Story query applies a limit without ordering by creation time

### Evidence

In `src/StoriesTray.jsx`, the public Story subscription is created as:

```js
query(stories, where('audience', '==', 'Public'), limit(40))
```

Unlike the current-user and friend Story queries in the same function, this public query has no `orderBy('createdAt', 'desc')`. The listener therefore receives a limited matching set without an explicit newest-first ordering guarantee.

The client later combines snapshots and sorts only the documents it received by `createdAt`. That client-side sort cannot recover newer public Stories excluded by the unordered 40-document query.

### Impact

The Stories tray can omit recent public Stories when more than 40 public Stories match the query. It may show an older subset rather than the latest public Stories, creating inconsistent discovery and visibility.

This is a retrieval-ordering issue, not a claim that Story audience rules are bypassed.

### Recommended correction

- Add explicit descending `createdAt` ordering to the public Story query, with the required Firestore composite index if prompted.
- Keep the result limit bounded and verify all query variants use deterministic newest-first ordering.
- Add emulator/integration coverage with more than 40 public Stories whose timestamps are deliberately out of insertion order; assert the latest 40 are returned.
- Verify pagination or live updates do not introduce duplicates or cause older records to displace newer records.

### Scope and safety

This is a source-level query review, not a live dataset reproduction. Documentation only. No application code, Firestore rules, production data, indexes, credentials, billing, IAM, or deployment were changed. No tests were run.
