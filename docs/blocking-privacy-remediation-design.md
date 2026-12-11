# Blocking privacy remediation design

Status: design only; no application or Firestore rules changed  
Reviewed: 2026-12-06

## Problem statement

The current client uses Firestore collection queries that can return records belonging to a member on the other side of a block relationship. The client then removes some of those records before rendering them. This is a presentation filter, not a database privacy boundary.

Confirmed current paths:

- `src/FriendsPanel.jsx`: loads `publicProfiles`. After PR #300, it uses Firestore's maximum 10 document IDs in a `not-in` query, then filters the complete combined `blocked` and `blockedBy` lists in the browser. This avoids the old large-block-list failure, but the additional blocked profile documents have already been downloaded before the client filter runs.
- `src/MessagesPanel.jsx`: also loads `publicProfiles` with at most 10 IDs excluded server-side, then filters the complete combined own/incoming block list in the browser. The block-list failure guard remains fail-closed for the UI.
- `src/App.jsx`: public-post feed reads and post-comment reads still require review as a separate data path. The UI filters blocked post authors and comment authors after loading. The block-list state used by the feed must not be treated as a server-side authorization boundary.
- `firestore.rules`: `publicProfiles` still allows list for any active member. Public post list authorization permits public-audience records without applying a block predicate; direct post gets do apply `canViewPost`. Story list authorization checks audience/friendship and block relationships, but its list rule cannot currently enforce expiry at the database boundary. Post-comment list authorization is inherited from parent-post visibility and does not test the comment author's block relationship.
- `src/LivePanel.jsx`: the client lists all documents with `status == 'live'` and filters stale heartbeats in the UI. The live-stream document currently contains host identity and broadcast metadata; broad list access is therefore a separate metadata-privacy concern.

Firestore Security Rules are not query filters. A rule condition that depends on each result document's author and a dynamic block lookup cannot be used to silently remove only matching results from a broad query. Tightening such a rule without changing the client query can cause the whole query to fail, including legitimate records.

## Status after the large-block-list fix

PR #300 fixes a usability limit in Friends and Messenger discovery. Firestore's `not-in` operator accepts at most 10 values, so the clients exclude up to 10 IDs in the query and apply the full block/blocked-by filter before rendering. This does **not** prevent the remaining matching profile documents from being transferred to the browser. It must not be described as closing the direct collection-list privacy gap.

The same distinction applies to public posts and comments: hiding a record after a client query is not equivalent to preventing its retrieval. A symmetric block policy also requires the server to account for both who the viewer has blocked and who has blocked the viewer. Do not assume that a client-side list containing both directions is complete or authoritative for security.

## Security objective

A blocked relationship must be enforced before private-to-that-relationship profile, post, or comment data is returned to the member's browser. This applies in both directions:

- If Alice blocks Bob, Bob must not retrieve Alice's protected profile, posts, or comments.
- If Bob blocks Alice, Alice must not retrieve Bob's protected profile, posts, or comments.
- The protection must remain correct for empty, small, and arbitrarily large block lists.
- Removing a block must restore only the access otherwise permitted by the content audience and friendship rules.
- Existing participant-only private messaging rules must remain unchanged.

## Options

### Option A — trusted read service (preferred for a strict boundary)

Move directory, feed, and comment-list reads that require per-author block evaluation behind a trusted server endpoint. The client sends its Firebase ID token and narrow pagination/filter parameters. The server verifies the token and active account status, loads the caller's authoritative block and blocked-by relationships, applies existing audience/friendship rules, and returns only permitted records.

The endpoint must:
- Derive the caller UID from a verified Firebase ID token; never trust a client-supplied UID.
- Enforce block relationships in both directions before returning records.
- Enforce Public/Friends/Only-me audience rules and existing friend relationship semantics.
- Return minimal fields and bounded pages; validate sort order, cursors, limits and filters.
- Avoid logging message or post body content unnecessarily.
- Prevent cache sharing across users; use private/no-store responses where applicable.
- Apply rate limits and audit operational errors without recording secrets.
- Keep Firestore client rules restrictive so users cannot bypass the endpoint with direct collection queries.
- Include integration tests for unauthorized, blocked, unblocked, non-friend, private-audience and large-block-list cases.

Trade-offs: strongest and most straightforward enforcement model, but it requires a maintained trusted backend, credential handling, deployment, monitoring, and a verified cost/billing decision. Firebase Admin SDK / Cloud Functions may require enabling Blaze billing. A separate Cloudflare Worker is another possible host but requires a carefully secured Firebase token verifier and privileged Firestore access. Neither backend should be deployed until the owner explicitly approves the selected provider, billing implications and operational ownership.

### Option B — materialized per-member feeds/directories

Create server-maintained per-member result collections containing only records permitted for that member, and update them when posts, profile visibility, friendships, or blocks change.

Trade-offs: reads can remain simple for the client, but write fan-out, backfills, race conditions, block/unblock cleanup, storage growth and consistency are substantial. It is not a safe quick patch and still requires trusted server-side writes.

### Option C — client-supplied `not-in` exclusions

This is not an acceptable final security solution. Firestore `not-in` has a finite operand limit, and the rules cannot establish that a client-supplied exclusion list is complete. Client filtering also occurs after data has already been downloaded.

## Recommended implementation sequence

1. Keep current behavior and document the limitation honestly until a tested replacement is ready. Do not add a broad block check to list rules while leaving incompatible queries in place.
2. Choose the trusted backend host only after reviewing cost, billing, secrets, monitoring and who will operate it.
3. Implement read-only directory, feed and comment endpoints with server-side identity, audience and bidirectional block checks.
4. Add automated integration tests proving that blocked records are never present in endpoint responses, including block lists larger than 30.
5. Switch the client to the endpoints and verify pagination, feed filters, directory search, comments, saved posts and profile navigation.
6. Only then deny the corresponding broad client-side Firestore list reads and deploy the tightened rules.
7. Verify production behavior with two real test accounts in both block directions, including after block/unblock and after refresh.

## Required regression matrix

| Scenario | Expected result |
|---|---|
| No block; public profile/post | Visible |
| Viewer blocks author | Author's profile, posts and comments omitted/denied |
| Author blocks viewer | Author's profile, posts and comments omitted/denied |
| Friends-only post; mutual friendship | Visible unless either side blocked |
| Friends-only post; no mutual friendship | Denied |
| Only-me post; different member | Denied |
| Block list has 30 entries | Same privacy result as any other size |
| Block list has more than 30 entries | Same privacy result; no unfiltered fallback |
| Block removed | Access restored only if audience permits |
| Direct document read bypass attempt | Denied when a block exists |
| Direct collection query bypass attempt | Denied or returns only server-authorized records |

## Explicit non-goals and safeguards

- Do not weaken or remove existing private conversation/message participant checks.
- Do not grant moderators general access to private messages.
- Do not put Firebase service-account credentials, Cloudinary API secrets, or other privileged credentials in the browser or repository.
- Do not enable Firebase billing, attach a payment method, or deploy a paid backend without explicit owner approval.
- Do not claim the block privacy issue is fixed until the new server boundary and regression suite are deployed and verified.


## 2026-12-06 source re-check

A fresh review of the current `main` branch confirms the following precise rule/query behavior. This section supersedes any ambiguous wording above:

- `publicProfiles`: `allow get` checks `!blockedEither(...)`, but `allow list` only checks `activeMember()`. Both `FriendsPanel.jsx` and `MessagesPanel.jsx` can therefore retrieve profiles from a broad directory query before hiding blocked members in client state. The `not-in` exclusion in FriendsPanel is only used for 1–30 IDs; MessagesPanel uses it only for 1–30 IDs in the current version. Neither client exclusion is an authorization boundary.
- `posts`: direct `get` uses `canViewPost`, which checks both block directions. The `list` rule permits any Public post without a block predicate, while the current public feed query filters by audience and order only. That means a blocked author's Public post can be returned by the query. The list rule does check blocks for the Friends/Friends-of-friends branch; the own-post branch is separately scoped by author ID.
- `posts/{postId}/comments`: `allow read` calls `canInteractWithPost(postId)`, which checks the parent post's author/audience and block relationship. It does not check the individual comment author's block relationship. Thus a comment by a blocked member can be returned when the parent post remains visible.
- These are three distinct gaps: broad profile directory listing, public-post list authorization, and comment-author visibility. A secure replacement must cover all three; fixing only the profile directory is insufficient.

No client-side `not-in` condition is treated as security enforcement. Do not tighten these rules in isolation: Firestore rules are not result filters, and an incompatible query may fail in full rather than omit only blocked records.
