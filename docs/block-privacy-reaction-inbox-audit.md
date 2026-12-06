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
