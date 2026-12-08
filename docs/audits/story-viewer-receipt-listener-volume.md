# Story viewer receipt listener volume audit

## Finding

`src/StoriesTray.jsx` attaches an unbounded `onSnapshot()` listener to the entire `stories/{storyId}/views` subcollection whenever the author opens their own Story. The callback copies every view receipt into component state. The UI then sorts and renders every viewer name and username and displays `Seen by {storyViews.length}`.

The number of view receipts is not bounded by the Story audience or by a query limit. As a Story becomes popular, opening it can download and continuously listen to every viewer document, retain the full list in memory, and re-sort/re-render the list after each snapshot. The UI genuinely needs individual viewer identities for the owner's viewer list, so replacing this with counts alone would remove existing functionality; it needs bounded pagination plus a separately maintained total.

## Existing authorization

The Firestore rules under `stories/{storyId}/views/{viewerUid}` allow reads only to an active member when the parent Story's `authorId` equals the authenticated UID. Viewers can create or update only their own receipt while the Story is visible and unexpired. The owner-only read boundary must remain in force after any pagination or aggregation change.

## Recommended direction

- Replace the full-subcollection listener with a bounded, ordered first page (for example, `orderBy('viewedAt', 'desc')` plus a conservative `limit`) and explicit cursor-based loading for older receipts.
- Keep the viewer list live only for the currently displayed page, and unsubscribe/reset its cursor when the selected Story, owner, or signed-in account changes.
- Provide the total "Seen by" value through a trusted aggregate maintained atomically with receipt creation, or a server-side count endpoint; do not present the current page length as the total.
- Make receipt writes idempotent per viewer UID and ensure repeated opens do not inflate the total.
- Preserve owner-only access to receipt identities and avoid exposing viewer names, usernames, or photo URLs through public Story or aggregate documents.

## Regression and performance coverage

- Opening an owned Story reads only the first bounded page, not every receipt.
- Loading more uses a stable cursor and does not duplicate or skip viewers when new receipts arrive.
- The displayed total remains correct when a viewer opens the Story repeatedly and when multiple viewers arrive concurrently.
- Non-owners, blocked members, inactive accounts, and expired Stories cannot read viewer identities or write new receipts contrary to existing rules.
- Listener cleanup occurs when the viewer changes Story, closes the viewer, signs out, or switches accounts.
- Empty pages, deleted receipts, and transient pagination failures leave the count and viewer list in a consistent, understandable state.

## Scope and safety

This is a source-level scalability audit, not a load test or fix. No viewer records, counters, rules, application code, credentials, billing, IAM, or deployment were changed. No automated tests or production measurements were run.
