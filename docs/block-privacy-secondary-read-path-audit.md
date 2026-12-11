# Block privacy secondary read-path audit

Status: source audit only; no application code or Firestore rules changed  
Reviewed against: `main`, 2026-12-06

## Purpose

The primary block-privacy contract covers member discovery, the public feed, and comments. A further source/rules pass identified adjacent reads that must be included in the migration checklist so a later rules change does not break legitimate app flows or leave secondary data exposure paths.

## Additional findings

### 1. Registration username availability query

Source: `src/App.jsx`, approximately lines 861–867.

Email/password registration checks uniqueness by querying:

```js
query(collection(db, 'publicProfiles'), where('username', '==', username))
```

The current `publicProfiles` rule allows all active members to list the directory. This query can retrieve a matching profile record without the direct-get block check applying. It also means simply denying broad `publicProfiles` list queries will break registration.

There is already a dedicated `usernameClaims/{normalizedUsername}` collection:
- `get` is allowed to signed-in users;
- `list` is denied;
- create/update/delete are owner-constrained.

**Recommended migration:** use a direct `getDoc` against `usernameClaims/{normalizedUsername}` for availability instead of querying `publicProfiles`. Verify that account creation and profile-edit flows claim, release, and update normalized usernames atomically and consistently before changing the registration path. Preserve case/normalization rules and handle legacy profiles whose claims may not have been backfilled. Do not assume the claim collection is complete until migration evidence confirms it.

### 2. Shared profile friends list

Source: `src/SharedProfileFriends.jsx`, approximately lines 17–22.

The shared profile component subscribes to:

```js
collection(db, 'users', profileUid, 'friends')
```

The rule calls `canViewFriendsList(profileUid)`, which correctly checks whether the viewer and list owner have blocked one another and enforces the owner's `friendsList` audience. However, it does not filter each returned friend document against the viewer's block relationship with that friend. A visible friend's list can therefore include a friend who has blocked the viewer or whom the viewer blocked.

This is a separate privacy decision from whether the viewer may see the list owner's friends list. The product must decide whether blocked members should be omitted from shared lists, and the trusted API contract must enforce that decision per friend record if so.

**Recommended migration:** include shared friends-list reads in the trusted directory service or define a separate paginated `/v1/profiles/{uid}/friends` endpoint. Verify visibility of the list owner first, then filter each friend UID in both block directions before returning only public friend-card fields. Keep the owner's list-audience policy intact. Do not use the current broad Firestore list query as the final privacy boundary if per-friend filtering is required.

### 3. Direct public profile and profile-detail reads

Source: `src/App.jsx`, shared profile loading and notification actor navigation.

These flows use direct document gets for `publicProfiles/{uid}` and `profileDetails/{uid}`. The current rules enforce bidirectional block checks for direct `publicProfiles` gets and profile-details visibility. These are not the same broad-list gap, but must be regression-tested after the migration:
- shared profile URL/deep link;
- notification actor navigation;
- own profile navigation;
- profile details with Public, Friends, Friends-of-friends, and Only-me audiences;
- blocked relationship in both directions.

Do not remove the direct-get checks or replace them with an unfiltered list read.

### 4. Public feed and comments are live listeners

Source: `src/App.jsx`, approximately lines 582–590 and 665–680.

The public feed is queried with a listener and then client-filtered. Comments are loaded using per-post listeners. The API migration must account for live-update expectations. A one-shot endpoint followed by no refresh would regress feed/comment updates.

Possible safe designs:
- bounded polling with server-side rate limits and a visible refresh strategy;
- server push/streaming through an authenticated gateway with per-viewer authorization;
- a materialized per-member feed with carefully maintained block invalidation.

Do not proxy unbounded Firestore listeners through a Worker without evaluating connection limits, cost, and authorization revalidation when blocks change.

## Required expanded migration checklist

Before broad Firestore list rules are tightened, account for all these callers:

| Data surface | Current caller | Migration / regression requirement |
|---|---|---|
| `publicProfiles` directory | FriendsPanel | Server-side two-way block filtering |
| `publicProfiles` directory | MessagesPanel | Server-side two-way block filtering |
| `publicProfiles` username query | App registration | Use usernameClaims direct get only after claim completeness is verified |
| `publicProfiles` direct get | Shared profile and notification actor | Retain direct-get block rule; test both block directions |
| `profileDetails` direct get | Shared profile and notification actor | Retain audience and block checks |
| `users/{uid}/friends` | SharedProfileFriends | Preserve owner audience; decide and enforce per-friend block filtering |
| Public `posts` list | App feed | Server-side author block and audience filtering |
| `posts/{postId}/comments` list | App feed comments | Parent authorization plus per-comment-author block filtering |
| Feed/comment updates | Firestore listeners | Preserve safe refresh/live-update behavior |

## Release rule

Do not deny all `publicProfiles` list reads until the registration username check has migrated and legacy username claim completeness is proven. Do not deny shared friends list reads until the UI is migrated or the rules intentionally preserve a safe, product-approved read model. Coordinate any rules change with client deployment and test registration, profile navigation, discovery, messages, feed, comments, and friends-list visibility using at least two accounts that block one another in both directions.

No conclusion in this audit means block privacy is fixed. The current gaps remain until the backend, client migration, restrictive rules, and two-account production tests are complete.


## 5. Shared friends list component does not apply viewer block state

Follow-up source recheck: `src/SharedProfileFriends.jsx` accepts only `user` and `profileUid`. It subscribes to the first 50 documents in `users/{profileUid}/friends` and renders every returned friend card. It does not subscribe to the viewer's `blocked` or `blockedBy` collections, accept block IDs from its parent, or filter each friend UID.

The rules still check whether the viewer may see the list owner's friends list, but do not filter individual entries based on the viewer's relationship with each listed friend. This confirms the issue is not merely a missing server-side filter: the current component also has no client-side suppression. Preserve the list-owner audience check and add a per-entry two-way block test.

## 6. Feed listeners refresh on block changes, but reactions/comments remain broad reads

Follow-up source recheck: `src/App.jsx`.

- The app listens to both the viewer's `blocked` and `blockedBy` collections. A change updates `blockedUserIds`, which tears down and recreates the feed listeners.
- Feed publication filters post authors in the client. The public-post query still listens to the broad Public audience query, so a blocked author's public post can still be delivered to the browser before it is hidden.
- Comment listeners subscribe to each visible post's full comments collection. Rendering filters comments by the viewer's combined block IDs, but the records are downloaded first.
- Like listeners subscribe to each post's full likes collection. The UI derives total count and emoji counts from every returned like; unlike comments, it does not currently filter blocked reaction authors even in the rendered aggregate.

Therefore block-state changes trigger a feed resubscription and the visible post/comment author filter updates, but this does not close the data-delivery gap. Reaction aggregates currently include blocked users' likes. The product decision on whether blocked reactions affect counts must be applied consistently to post and story reactions.

### Additional regression cases

- Open a shared profile with a visible friends list containing A; have A block viewer B and then reverse the direction. Confirm A's card is removed without requiring a full page reload.
- Keep a public post by C visible while A (a commenter or liker) blocks viewer B. Confirm A's comment and reaction are not delivered to B by the final read service, and the chosen count policy is applied.
- Change block state while feed/comment/reaction listeners are open; verify stale records disappear immediately and are not reintroduced by old snapshots or cached state.
- Confirm feed listener teardown and resubscription do not briefly republish stale blocked-author posts while the new authorized snapshot is loading.
