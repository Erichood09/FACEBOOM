# Block privacy: reaction and inbox audit

Status: source/rules audit only; no application code or Firestore rules changed. Reviewed against main on 2026-12-06.

## Findings

### Post reactions are authorized by the parent post, not the reaction author

In `firestore.rules`, `/posts/{postId}/likes/{likeId}` reads require an active member and `canInteractWithPost(postId)`. This verifies the viewer's relationship with the post author, but does not check whether the individual reaction owner has blocked the viewer or is blocked by the viewer. Because reaction documents are keyed by member ID and contain `userId`, the collection can reveal a blocked member's identity and reaction on a post that remains visible.

The existing rules test around `tests/firestore.rules.test.js` 589–616 verifies that a viewer cannot read the likes/comments collection after the **post author** blocks that viewer. It does not test a reaction author blocking the viewer while the post author remains unrelated. The missing case is therefore not covered by that passing test.

Product decision required: should blocked members' reactions be hidden from reaction details and counts? If yes, a trusted per-viewer read service must filter each reaction in both block directions. Firestore rules cannot silently filter individual documents from a broad collection query.

### Story reactions have the same per-author gap

In `firestore.rules`, `/stories/{storyId}/reactions/{reactionUid}` reads verify that the parent story is visible and unexpired, but do not check the reaction owner's block relationship with the viewer. A visible story may therefore reveal a blocked member's reaction identity and emoji.

The existing story-reaction test around `tests/firestore.rules.test.js` 1577–1643 verifies owner-keyed writes, audience, and expiry, but does not seed a block between the viewer and a different reaction author before reading that reaction. Add that missing two-account case.

Apply the same documented policy as post reactions, and test both block directions and expired stories.

### Inbox summaries can remain readable after an incoming block

In `firestore.rules`, `/users/{userId}/inbox/{conversationId}` allows the owner to list/read summaries without checking whether either conversation participant has blocked the other. Conversation and message reads do check both participants. A blocker can delete the other member's inbox summary in the block batch, but the reverse-side summary may remain readable.

The inspected `src/MessagesPanel.jsx` subscribes to both the viewer's `blocked` and `blockedBy` collections, combines them, and filters conversations in the UI using `otherUid`. So the visible inbox list is already hidden client-side in both block directions. However, it still subscribes to and downloads every inbox summary before that filtering occurs; the Firestore inbox rule itself permits the owner-scoped query without a block check. The gap is therefore unauthorized data delivery to the client/cache rather than a currently visible stale preview. The security requirement remains to prevent those summaries and previews from being delivered at all when the other participant has blocked the viewer.

Product decision required: should a block immediately hide both participants' inbox summaries and previews? If yes, update block/unblock invalidation and use a trusted two-way filtered inbox read. Do not rely on a one-sided client filter.

### Notifications are delivered before actor block filtering

Source: `src/NotificationsPanel.jsx` and `firestore.rules` `/users/{userId}/notifications/{notificationId}`.

The notification panel subscribes to the member's latest 50 notifications and renders `actorName` and the event without checking the actor against the member's `blocked` and `blockedBy` sets. The Firestore rule at `/users/{userId}/notifications/{notificationId}` allows the owner to get/list notifications; it does not filter records by actor. Existing tests around lines 52–80 and 1646–1694 cover recipient privacy, valid atomic creation, and notification preferences, but do not test a later block between recipient and actor. A notification from a member who has since blocked the viewer (or whom the viewer has blocked) can therefore remain visible, including the actor's stored display name and the fact of an interaction.

Product decision required: define whether historical notifications from a newly blocked actor should be hidden, retained, or shown in a neutralized form. If hidden, filter at the trusted read boundary rather than only after delivery to the browser. Also ensure notification deep links cannot reveal content that is no longer accessible.

### Shared friends lists need per-entry filtering

The shared friends-list rule checks whether the viewer may see the list owner's audience, but does not check the viewer's block relationship with each friend listed. This remains a separate policy and filtering requirement.

## Required regression matrix

| Surface | Test |
|---|---|
| Post reactions | A blocks B; visible post by C has reactions from A and B; verify chosen identity/count policy |
| Story reactions | A blocks B; visible story by C has reactions from A and B; verify chosen policy |
| Inbox summary | A blocks B; verify both users' previews and participant identity match product policy |
| Conversation/messages | Neither participant can read or send after a block, including already-open listeners |
| Shared friends list | A views C's visible list containing B; test A/B block in both directions |
| Notifications | A and B interact; either side blocks the other; verify actor identity, event, and deep link policy |
| Reaction author vs. parent author | Keep parent C unblocked; have reaction author A block viewer B; verify B cannot retrieve A's reaction under the selected policy |
| Block/unblock | Verify listener updates and stale-cache invalidation |

## Release requirements

- Define block semantics separately for content authors, reaction authors, friends-list owners, friends-list entries, and conversation participants.
- Migrate affected reads to a trusted per-viewer read boundary or proven materialized model.
- Preserve pagination, live refresh, and block/unblock invalidation.
- Add Firestore emulator tests and service integration tests for per-record filtering.
- Do not tighten broad collection rules until legitimate clients are migrated.
- Do not create privileged credentials, enable billing, provision a backend, or deploy production changes without explicit owner approval.

No production data, credentials, IAM settings, billing, application code, Firestore rules, or deployments were changed.


### Notification deep-link recheck

The notification click handler in `src/App.jsx` routes post-like/comment notifications to the shared-post view, story notifications to the story tray, message notifications to the inbox, friend notifications to the friends panel, and other actor notifications to a direct public-profile lookup.

The direct-read boundary is stronger than the notification-list boundary:
- `publicProfiles/{actorUid}` direct get is denied when either member has blocked the other.
- `posts/{postId}` direct get uses `canViewPost`, which checks both block directions and audience.
- `stories/{storyId}` direct get uses `canViewStory`, which checks both block directions and audience.
- Message notifications open the inbox rather than supplying message content; the inbox UI currently filters blocked participants, although the owner-scoped inbox query still downloads summaries before filtering.
- Profile-details reads are separately audience- and block-checked.

Therefore the current notification issue is the delivery/display of stored actor identity and event metadata before a user clicks. The inspected deep links do not bypass the direct profile, post, or story read checks. Preserve those direct-read checks in any future trusted notification service, and add integration tests proving that clicking a historical notification after either block direction does not reveal the protected target. Also test that a denied deep link leaves the user on a safe screen with no stale content in component state.


## Block-action cleanup and UI rendering recheck

### What the current block button actually changes

Source: `src/SafetyActions.jsx`.

When a member blocks another member, the client first commits a batch that:
- creates the blocker's `users/{blockerUid}/blocked/{targetUid}` record;
- creates the reciprocal `users/{targetUid}/blockedBy/{blockerUid}` mirror;
- deletes the friendship records in both directions.

It then separately queries and deletes friend-request records in both directions, followed by inbox summaries for the target member. The inbox cleanup is not part of the original block batch. It runs after the block is already active, in subsequent operations.

This means a successful block record does not prove all cleanup completed. The UI explicitly reports that the member remains blocked if later cleanup fails, but some records may remain. In particular:
- the cleanup query only enumerates the blocker's inbox summaries with `otherUid == targetUid`; it then attempts to delete both participants' summaries;
- inbox list rules still allow each owner to read their own summaries without checking the other participant's current block state;
- if the cleanup query or a later batch fails, a residual summary can still be downloaded by its owner even though the conversation/message rules deny interaction.

The server-side read contract must therefore enforce block state independently of best-effort document cleanup. Cleanup is useful for hygiene, not authorization.

Unblocking deletes the block and reciprocal mirror only. It does not restore the friendship or old inbox summary; the UI says a new message is required to create a fresh conversation summary. Preserve this behavior in migration tests.

### Existing reaction UI renders every reaction returned by Firestore

Source: `src/StoriesTray.jsx`.

For a selected story, the client subscribes to the full `stories/{storyId}/reactions` collection and stores every returned reaction. It computes emoji counts by reducing the entire returned array, then displays those counts. Thus the issue is not only a possible reaction identity/detail leak: blocked reaction records contribute to visible aggregate counts as well.

The same policy question applies to post likes: decide whether a blocked member's reaction should be omitted from identity/details only, or also excluded from counts. Do not silently change counts in the UI without making the policy consistent across post and story reactions.

### Notifications are not cleaned up by the block operation

The block handler does not query, redact, or delete historical notifications in either participant's notification collection. The notification panel reads the latest 50 owner-scoped notifications and displays stored `actorName` and event text without consulting the current block lists. Therefore blocking does not itself remove existing actor identity/event metadata from notification history.

A future trusted notification read must apply the approved historical-notification policy at delivery time. Deleting notification documents as best-effort cleanup is not a substitute for that read-time authorization, and any retention/deletion policy must be explicit.

### Additional tests

- Force inbox-summary cleanup to fail after the block batch succeeds; verify the residual summary is not delivered by the trusted read path.
- Leave an old notification in place, block its actor in either direction, and verify the selected history policy is applied before it reaches the client.
- Keep a visible story by C with a reaction by A; have A block viewer B; verify both reaction identity and aggregate count follow the approved policy.
- Verify unblocking removes only the block relationship and does not silently recreate friendship or old inbox summaries.
- Test large inbox cleanup batches and partial failure/retry behavior; the authorization result must remain correct throughout.


## Notification creation can reuse stale source records after a block

Follow-up Firestore Rules recheck: `firestore.rules`, `/users/{userId}/notifications/{notificationId}` create rule (approximately lines 275–335).

The notification rule validates the actor UID, recipient UID, preference, and event-specific source record. However, it does not independently require `!blockedEither(request.auth.uid, userId)`.

For friend requests and acceptances, the corresponding friend-request create/update rules also check the current block relationship. For post likes, comments, story reactions, and messages, their source writes likewise enforce block/audience/conversation checks when those source records are created. That protects a correctly atomic event batch at the time of interaction.

There is still a gap: the notification rule uses `existsAfter` / `getAfter` to validate that a source record exists and belongs to the actor, but those checks also succeed for a source record that was created earlier. If actor A and recipient B interacted while allowed, then A blocks B (or B blocks A), A may be able to attempt a later notification create referencing the already-existing like/comment/story reaction/message. The notification create rule itself does not re-check the current two-way block state. This is a separate authorization check from the original source write.

**Required rule-level fix before release:** add an explicit two-way block check between `request.auth.uid` and the notification recipient `userId` to the notification create rule, and test both block directions with previously existing source records. Keep the event-specific source validation and notification preference checks. Do not change the deployed rules until the complete client/read-service migration and emulator regression suite are ready.

### Additional notification-create tests

- Create a valid source interaction while A and B are not blocked; then block A/B in either direction and attempt to create a notification referencing the existing source record. The notification create must be denied.
- Repeat for each source-backed notification type: post_like, post_comment, story_reaction, and message.
- Confirm a new valid interaction and its notification still succeed when neither direction is blocked.
- Confirm friend_request and friend_accept remain denied under either block direction, including a stale pending/accepted request record.


## Reaction deletion after a block: owner cleanup differs by content type

Follow-up rule recheck of `firestore.rules`:

- Post likes: a member may delete their own like by matching the like document ID or stored `userId`. This delete path does not require the parent post to remain visible. A block therefore does not prevent the liker from removing their own post reaction.
- Comments: a member may delete their own comment by matching `authorId`. This delete path does not require the parent post to remain visible. A block therefore does not prevent the commenter from removing their own comment.
- Story reactions: deletion requires the reaction document ID to match the caller and `canReactToParentStory()` to pass. That helper requires the story author to remain visible to the reacting member and the story to remain unexpired. If the story author blocks the reacting member, the reaction owner can no longer delete their own reaction through the current rule. The story author cannot delete another member's reaction through this nested rule either.

This can leave a story-reaction document stranded until the story expires or is otherwise removed. It is a cleanup/consistency issue distinct from the more serious read-side issue: other viewers can currently read the full reactions collection without per-reaction-author block filtering.

**Design requirement:** decide whether reaction owners should retain a narrowly scoped delete permission for their own reaction after the parent story becomes inaccessible or expires. If so, the delete rule should validate only ownership and safe document shape/existence, without granting read access or permitting create/update after a block. Add tests proving the owner can remove only their own reaction and cannot read or modify other reactions. Consider a bounded server cleanup for expired story reactions if Firestore TTL or a trusted cleanup job is adopted.

### Additional tests

- Member A reacts to C's story; C blocks A; A attempts to delete A's own reaction. Record the intended policy and verify it.
- A cannot delete another member's story reaction.
- A cannot create/update a story reaction after C blocks A.
- Confirm expiry and block state do not accidentally grant reaction reads to unrelated viewers.


## Blocked comment authors can still edit existing comments

Follow-up Firestore Rules comparison: `firestore.rules` under `/posts/{postId}/comments/{commentId}`.

Comment creation requires `canInteractWithPost(postId)`, so a member cannot create a new comment after either side blocks the other. However, the comment update rule currently checks only that the caller owns the comment, preserves `authorId`, changes only `text` and `editedAt`, and validates the text. It does **not** call `canInteractWithPost(postId)`.

Consequently, a comment author who is blocked by the post author (or blocks the post author) can still edit an existing comment while the parent post remains visible to other members. This differs from post-like updates and story-reaction updates, which re-check current parent visibility/block state.

**Recommended rule correction:** require `canInteractWithPost(postId)` on comment updates, preserving the existing ownership and field-diff checks. Keep comment deletion available to the owner as a narrow cleanup action after a block; deletion does not expose or change another member's content.

### Regression tests

- A comments on C's public post; C blocks A; A's attempt to edit the existing comment must be denied.
- A comments on C's post; A blocks C; A's attempt to edit the comment must be denied.
- With no block and a visible parent post, A can still edit A's own comment.
- A cannot edit another member's comment.
- After either block direction, A can still delete only A's own comment if owner cleanup remains the chosen policy.


## Block mirror can be deleted independently of the actual block

A further rules integrity issue exists in `firestore.rules` under `/users/{userId}/blockedBy/{blockerUid}`:

```
allow delete: if activeMember() && request.auth.uid == blockerUid;
```

This authorizes the blocker to delete the recipient's `blockedBy/{blockerUid}` mirror at any time, even while `users/{blockerUid}/blocked/{userId}` still exists. The normal unblock UI deletes both documents atomically, but Firestore Rules must also prevent a client from issuing a standalone mirror deletion.

The mirror is how the blocked member learns about incoming blocks and filters the blocker from discovery/feed/messaging UI. Deleting only the mirror does not remove the authoritative block or bypass direct interaction checks, but it breaks the consistency of the two-direction block state and can cause the blocked member's client-side hiding to stop working.

**Recommended rule correction:** permit the blocker to delete the mirror only when the authoritative block document is absent in the post-write state, e.g. require `!existsAfter(/databases/$(database)/documents/users/$(blockerUid)/blocked/$(userId))`. This should preserve the existing atomic unblock batch, which removes both records together.

### Regression tests

- Blocker cannot delete only the recipient's `blockedBy` mirror while the authoritative `blocked` document remains.
- The normal atomic unblock operation can delete both documents together.
- The blocked member cannot delete or modify the mirror.
- A failed/partial unblock batch leaves both records unchanged.
- Removing the mirror must never itself remove or weaken the authoritative block.


### Client implementation cross-check

The current `src/SafetyActions.jsx` unblock path deletes the owner's `blocked/{targetUid}` record and the target's `blockedBy/{ownerUid}` mirror in one Firestore batch. Therefore, the proposed `!existsAfter(authoritativeBlockPath)` condition on mirror deletion is compatible with the existing normal unblock flow and closes the standalone-delete path without requiring a client redesign.

The same file commits the two block records together before beginning friend-request and inbox cleanup. Those later cleanup steps run in separate batches; failures can leave stale friend-request or inbox-summary documents, but the authoritative block remains in place and Firestore conversation/message writes independently reject blocked pairs. This remains a cleanup/metadata exposure issue, not a way to send new messages through the blocked conversation.


## Authoritative block can be created without its reciprocal mirror

A final block-state consistency check found the inverse of the standalone-mirror deletion issue.

In `firestore.rules`, creation of `users/{userId}/blocked/{blockedUid}` validates ownership, active account status, the target UID, and the allowed fields. It does not require the matching `users/{blockedUid}/blockedBy/{userId}` mirror to exist in the post-write state.

The current `src/SafetyActions.jsx` UI creates both documents in one batch, but Firestore Rules also authorize direct client writes that bypass that UI. A client can therefore create only the authoritative block record. Direct post/profile/conversation checks that consult `blockedEither` still enforce the block, but the target's `blockedBy` listener will not learn about it. That can leave discovery/feed/message presentation and other client-side block filtering inconsistent.

**Recommended rule correction:** require the matching reciprocal `blockedBy` mirror to exist after creation of the authoritative block, using `existsAfter(/databases/$(database)/documents/users/$(blockedUid)/blockedBy/$(userId))`. Keep the reciprocal mirror's existing create-side requirement that the authoritative block exists after the write. Together, those conditions require the normal two-document atomic batch.

### Regression tests

- Creating only the authoritative `blocked` document is denied.
- Creating only the reciprocal `blockedBy` mirror is denied.
- Creating both records in the normal atomic batch succeeds.
- Normal atomic unblock deletes both records successfully.
- A failed block batch leaves neither record; no half-block state is committed.
- Direct authorization still denies interactions whenever either authoritative block record exists.

This is a rules-level consistency gap, not evidence that direct authorization checks are bypassed. Do not deploy the proposed rule change until the complete emulator suite is passing and the coordinated block-read migration is ready.


## Authoritative block can be deleted without removing the reciprocal mirror

The same `users/{userId}/blocked/{blockedUid}` rule allows the owner to delete the authoritative block document without requiring the reciprocal `users/{blockedUid}/blockedBy/{userId}` mirror to be absent after the write.

The current `src/SafetyActions.jsx` unblock flow deletes both documents in one atomic batch, but Firestore Rules also permit a direct standalone delete of only the authoritative record. This can leave the target's `blockedBy` listener and client-side filters treating the relationship as blocked after the authoritative block has ended. Direct server-side checks using `blockedEither` will no longer see that relationship, so the stale mirror can create inconsistent UI and filtering.

**Recommended rule correction:** require the reciprocal mirror to be absent after deletion of the authoritative block, e.g. `!existsAfter(/databases/$(database)/documents/users/$(blockedUid)/blockedBy/$(userId))`. This should permit the existing atomic unblock batch, which removes both documents together, while denying a standalone deletion.

### Regression tests

- Deleting only the authoritative `blocked` record is denied while the reciprocal mirror remains.
- The normal atomic unblock batch removes both records successfully.
- The blocked member cannot delete the authoritative record or reciprocal mirror.
- A failed atomic unblock leaves both records unchanged.
- Standalone deletion of either half of the pair is denied.


## Existing friend requests remain readable after a block

The `/friendRequests/{requestId}` read rule permits either participant to read a request based only on `fromUid` or `toUid`. It does not check `blockedEither(fromUid, toUid)`.

The create rule and accept/update rule do check current block state, so a blocked pair cannot create a new request or accept a pending request after the block. However, if a request was created before either member blocked the other, it remains readable until cleanup deletes it. `src/FriendsPanel.jsx` subscribes to incoming and outgoing request queries and filters only for `status === 'pending'`; it does not filter either block list in those snapshot callbacks. Since block cleanup is a later, separate operation and can fail, the stale request can continue to deliver the other member's stored name, username, photo URL, and request metadata to the client and can remain visible in the Requests UI.

**Recommended correction:** make the read rule deny a friend-request read when either direction is currently blocked, and clear or safely neutralize any corresponding in-memory request state when block subscriptions change. Keep participant ownership checks and existing create/accept constraints. Because Firestore Rules are not query filters, verify that the existing broad participant queries remain valid under the revised condition; if query proof fails, migrate those reads to the trusted filtered service rather than weakening the rule.

### Regression tests

- Create a pending request while A and B are unblocked; A blocks B; both participants' reads are denied under the selected policy, even if cleanup fails.
- Repeat with B blocking A.
- A blocked pair cannot accept a stale pending request.
- Unblocked participants can still read and accept valid pending requests.
- Block/unblock listener updates clear stale request cards and do not restore old requests automatically.
