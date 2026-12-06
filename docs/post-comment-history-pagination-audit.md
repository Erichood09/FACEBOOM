# Post comment history pagination and listener audit

## Finding

`src/App.jsx` creates a live comments query for every loaded feed post using `orderBy('createdAt', 'asc')` without a `limit()` or cursor. The listener maps the entire comments subcollection into `commentsByPost`.

The feed itself is bounded, but comment history is not. A popular or long-lived post can therefore cause an unbounded initial read and keep every comment document in a live listener. Because the effect subscribes for each post in the feed window, this cost can multiply across many posts.

This is distinct from the private-message history pagination audit: this finding concerns public post comment subcollections and their per-post live listeners.

## Recommended direction

- Load a bounded recent comment window per post, with a clear “Load older comments” action and cursor pagination.
- Keep a small live listener for the newest comments rather than subscribing to the full historical collection.
- Deduplicate by comment document ID when combining live and paginated results; preserve chronological display order.
- Reset or cancel comment pagination state when the post is removed from the feed, the viewer changes, or access to the post is lost.
- Verify comment creation, editing, deletion, reply threading, and notification deep-links still work with partial history loaded.

## Regression coverage

- A post with substantially more comments than the initial window loads only the configured recent page.
- Loading older pages neither duplicates nor drops comments when new comments arrive.
- New comments appear promptly in the live window.
- Switching users or losing post visibility clears stale comment state and listeners.
- Multiple feed posts do not create unbounded comment reads.

## Scope and safety

This is a source-level audit and recommendation, not a fix or a load test. No application code, Firestore rules, comment documents, credentials, billing, IAM, or deployment were changed. No automated tests or production behavior tests were run.