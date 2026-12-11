# Block privacy read API contract

Status: design only; no runtime code, Firestore rules, secrets, billing, or deployment changed  
Reviewed: 2026-12-06

## Purpose and scope

Define the minimum trusted read boundary needed to remove three confirmed block-privacy leaks:

1. Member-directory results currently fetched by Friends and Messages.
2. Public-feed results currently fetched before blocked authors are hidden in the browser.
3. Comment lists where the parent post is visible but an individual comment author is blocked.

This contract covers read-only discovery/feed/comment data. It does not authorize writes, change private-message access, or grant moderator access. Existing friend-request, friendship, post-write, reaction, and messaging flows remain on their current paths until separately reviewed.

## API surface

All routes require an HTTPS POST and a valid Firebase ID token in the Authorization header:

`Authorization: Bearer <Firebase ID token>`

The caller UID is derived only from the verified token. No request body may select a viewer UID.

### 1. POST /v1/directory

Request:

```json
{
  "search": "optional name or username prefix",
  "pageSize": 20,
  "cursor": null
}
```

Response:

```json
{
  "items": [
    {
      "uid": "member uid",
      "fullName": "Display name",
      "username": "handle",
      "country": "optional country",
      "bio": "optional public bio",
      "photoURL": "optional profile image URL",
      "coverPhotoURL": "optional cover image URL"
    }
  ],
  "nextCursor": "opaque cursor or null"
}
```

Rules:
- Exclude the caller's own record from discovery results.
- Exclude a candidate if either caller->candidate or candidate->caller block record exists.
- Apply the account-status and profile-discovery policy before returning a record.
- Return only fields already intended for the public profile surface; never return email, phone, private settings, private media IDs, or internal moderation fields.
- Search must be bounded and indexed; do not download the entire profile collection to perform a server-side substring scan.
- Cursor must be opaque, signed or otherwise bound to the query shape and caller; reject malformed or cross-query cursors.

### 2. POST /v1/feed

Request:

```json
{
  "pageSize": 20,
  "cursor": null,
  "scope": "home"
}
```

Response:

```json
{
  "items": [
    {
      "id": "post id",
      "authorId": "member uid",
      "authorName": "display name",
      "authorUsername": "handle",
      "authorPhotoURL": "optional URL",
      "text": "post text",
      "media": [],
      "audience": "Public",
      "createdAt": "timestamp"
    }
  ],
  "nextCursor": "opaque cursor or null"
}
```

Rules:
- Exclude posts when either direction of block exists between caller and author, regardless of audience.
- Apply audience checks: Public may be returned only absent a block; Friends requires the same mutual-friend semantics as the current product; Friends-of-friends must use a defined, tested relationship calculation; Only-me is author-only.
- Never trust a client-supplied author UID, audience decision, block list, friendship list, or visibility flag.
- Bound page size (maximum 50), validate cursor and sort order, and return only fields required by the feed.
- If current product semantics for Friends-of-friends cannot be reproduced exactly, fail closed for that scope rather than broaden visibility.
- This endpoint must preserve the existing feed's ordering and pagination behavior or document a reviewed migration.

### 3. POST /v1/posts/{postId}/comments

Request:

```json
{
  "pageSize": 30,
  "cursor": null
}
```

Response:

```json
{
  "items": [
    {
      "id": "comment id",
      "authorId": "member uid",
      "authorName": "display name",
      "authorUsername": "handle",
      "authorPhotoURL": "optional URL",
      "text": "comment text",
      "createdAt": "timestamp"
    }
  ],
  "nextCursor": "opaque cursor or null"
}
```

Rules:
- First authorize visibility of the parent post using its current audience/friendship rules and both block directions between caller and post author.
- Independently exclude each comment whose author is blocked by the caller or has blocked the caller. Parent-post visibility does not authorize every comment author.
- Do not return comments for a missing, deleted, or inaccessible parent post.
- Bound page size (maximum 50), validate cursor and post ID, and preserve chronological ordering required by the UI.
- Do not include private profile fields or unrelated conversation data.

## Shared authentication and authorization requirements

The service must:
- Verify Firebase ID-token signature, issuer, audience/project ID, expiry, and subject using Google's current Firebase token-verification mechanism. Reject malformed tokens and tokens for another Firebase project.
- Check current account status from trusted Firestore data on every request (or a rigorously bounded cache with immediate invalidation for suspension/ban). Suspended or banned accounts must not read.
- Treat the Firebase token's moderator claim as irrelevant to these member read routes.
- Read authoritative block and blockedBy records server-side. A missing, unreadable, or inconsistent block lookup must fail closed; never fall back to a client-provided list.
- Use least-privilege server credentials, held only in the selected backend's secret manager. Never place service-account private keys or privileged tokens in browser code, GitHub source, build variables exposed to clients, or logs.
- Use private, non-shared cache behavior (`Cache-Control: private, no-store`) unless a later security review approves a safe per-user cache key and invalidation design.
- Enforce request body limits, strict schemas, bounded page sizes, rate limits, timeouts, and generic client-facing errors.
- Avoid logging post text, comment text, profile data, ID tokens, or secrets. Operational logs may include route, outcome, latency, request correlation ID, and non-sensitive error codes.
- Return a consistent JSON error envelope without exposing Firestore paths, token-verification internals, or credentials.

## Backend adapter decision

The API contract is independent of hosting provider. A Cloudflare Worker is a possible HTTP host, but it does not automatically provide Firebase Admin SDK access. Any Worker implementation must explicitly and securely implement Firebase ID-token verification and privileged Firestore access (for example, Google OAuth service-account JWT exchange plus Firestore REST), with key rotation, token caching, narrow IAM permissions, and careful error handling. A Firebase Cloud Function using the Admin SDK is another option but may require a Firebase billing-plan change.

Before implementation or deployment, the owner must approve:
- hosting provider and exact billing implications;
- whether any paid plan or payment method is required;
- service-account/IAM scope and secret storage;
- monitoring, rate-limit ownership, incident response, and ongoing maintenance.

No billing upgrade, payment method, privileged credential, production secret, backend resource, or deployment is authorized by this design document.

## Client migration and Firestore rule sequence

1. Implement and test the three read endpoints without changing production rules.
2. Add a client API adapter that obtains a fresh Firebase ID token and calls these endpoints.
3. Switch Friends discovery, Messages recipient directory, public feed, and post comments to the server responses. Preserve existing UI fields, pagination, loading states, and error handling.
4. Audit all remaining direct reads of `publicProfiles`, public `posts`, and `posts/{postId}/comments`, including profile navigation and saved-post behavior. A migration is not complete while a bypass query remains.
5. Add Firestore rules tests proving that the corresponding broad client list queries are denied after all legitimate consumers have migrated.
6. Deploy the client and tightened rules in a coordinated release, with rollback steps prepared. Do not tighten rules first.
7. Verify with two real test accounts in both block directions, including refresh, pagination, more than 30 blocked IDs, block/unblock, and direct Firestore query bypass attempts.

## Required security and behavior tests

| Area | Test | Expected result |
|---|---|---|
| Authentication | Missing, malformed, expired, wrong-project token | 401; no data |
| Account status | Active, expired suspension, current suspension, banned | Only active/expired-suspension accounts can read |
| Directory | No block, caller blocks candidate, candidate blocks caller | Only unblocked candidate returned |
| Directory | 0, 1, 30, 31, and hundreds of block records | Identical privacy behavior; no unfiltered fallback |
| Directory | Caller UID injected in body | Ignored/rejected; token UID remains authority |
| Feed | Public author with no block | Returned |
| Feed | Public author blocked in either direction | Omitted |
| Feed | Friends / Friends-of-friends / Only-me | Exact audience semantics; fail closed if unresolved |
| Comments | Visible parent and unblocked commenter | Returned |
| Comments | Visible parent and commenter blocked in either direction | Omitted |
| Comments | Parent inaccessible or missing | No comments returned |
| Pagination | Cursor altered, replayed for another user/query, malformed | Rejected safely |
| Abuse controls | Oversized body, excessive page size, request burst | Rejected or rate-limited |
| Caching | Two viewers request same route | No cross-viewer cached data |
| Failure mode | Block lookup or authorization data unavailable | Fail closed; never return unfiltered data |
| Regression | Direct broad Firestore queries after migration | Denied by rules; approved app paths still work |

## Explicit non-goals

- No changes to private conversations or message-content access.
- No moderator bypass or moderator access to member directories through this API.
- No block/unblock writes or changes to friend-request semantics.
- No Cloudinary deletion, account deletion, payments, Meta integration, or unrelated features.
- No claim that block privacy is fixed until implementation, tests, client migration, restrictive rules, and production two-account verification all pass.
