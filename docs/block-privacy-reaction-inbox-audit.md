# Block privacy: reactions and inbox secondary audit

Status: source/rules audit only; no application code or Firestore rules changed  
Reviewed against: `main`, 2026-12-06

## Purpose

This review checks secondary surfaces that can expose activity or identity after a block. It complements the primary member-directory, public-feed, comment, username-claim, and shared-friends-list findings.

## Findings

### 1. Post likes/reactions are authorized by the parent post, not the reaction author

Source: `firestore.rules`, `/posts/{postId}/likes/{likeId}` (around lines 655–676).

The read rule is `activeMember() && canInteractWithPost(postId)`. That checks whether the viewer can interact with the post author, but does not check whether the individual reaction owner has blocked the viewer or is blocked by the viewer.

Because reaction documents are keyed by member ID and include `userId`, reading the collection can expose the identity and reaction of a blocked member on a post that remains visible.

**Required decision/fix:** decide whether blocked members' reactions should be hidden from reaction details and counts. If hidden, the trusted read service must filter each reaction by both block directions. Keep aggregate counts consistent with the chosen policy; do not expose blocked identities through an unfiltered collection read. Firestore rules cannot silently filter individual reaction documents from a broad collection query.

### 2. Story reactions have the same author-level gap

Source: `firestore.rules`, `/stories/{storyId}/reactions/{reactionUid}` (around lines 573–594).

The reaction read rule checks that the parent story is visible and unexpired, but not the reaction owner's block relationship with the viewer. A visible story may therefore reveal a blocked member's reaction identity/emoji.

**Required decision/fix:** apply the same per-reaction block policy as post reactions. Test both directions and expired stories. Do not infer that story visibility automatically authorizes every reaction author's identity.

### 3. Inbox summaries remain readable after a block

Source: `firestore.rules`, `/users/{userId}/inbox/{conversationId}` (around lines 206–250); `src/MessagesPanel.jsx`.

The inbox rule allows the owner to get/list their inbox summaries without rechecking whether either conversation participant has blocked the other. The conversation and message rules do recheck the two participants' block relationship, and a blocker can delete the other member's inbox summary during the block batch. However, the reverse-side inbox summary can remain readable by its owner after someone else blocks them.

The client currently reads the viewer's own `blocked` collection, and its available-conversation filter checks `blockedUserIds`; it does not use a corresponding incoming `blockedBy` list in the inspected MessagesPanel path. Thus a member who has been blocked may still see a stale inbox summary (including its last-message preview and other participant identity) even though opening the conversation is denied.

**Required decision/fix:** define whether blocking must immediately hide both participants' inbox summaries and previews. If yes, update the block/unblock transaction strategy and server-side inbox read path so both sides are invalidated/filtered. The current client-side filter of only outgoing blocks is not a complete two-way policy. Preserve legitimate conversation access when no block exists.

### 4. Shared friends-list per-entry filtering remains open

Source: `src/SharedProfileFriends.jsx` and `firestore.rules` `/users/{userId}/friends/{friendUid}`.

The rule authorizes visibility of the list as a whole based on the list owner's audience. It does not evaluate the viewer's block relationship with each listed friend. The earlier audit records this as a separate per-entry policy requirement.

## Expanded regression matrix

| Surface | Required two-account test |
|---|---|
| Post reactions | A blocks B; visible post by C has reactions from A and B; verify chosen identity/count policy |
| Story reactions | A blocks B; visible unexpired story by C has reactions from A and B; verify chosen policy |
| Inbox summary | A blocks B; verify both users' inbox previews and participant identity are hidden/retained exactly as product policy specifies |
| Conversation/messages | Confirm neither participant can read or send after a block, including already-open listeners |
| Shared friends list | A views C's visible list containing B; A/B block in both directions; verify B's card behavior |
| Block/unblock | Verify both directions, listener updates, and stale cache invalidation |
| Notifications | Verify historical notifications from a newly blocked actor follow the documented product policy |

## Release requirements

- Decide and document block semantics separately for content author, reaction author, friend-list owner, friend-list entry, and conversation participant.
- Migrate affected reads to a trusted per-viewer read boundary or a proven materialized read model.
- Preserve pagination, listener refresh, and block/unblock invalidation.
- Add Firestore emulator tests for the underlying authorization rules and service integration tests for per-record filtering.
- Do not tighten broad collection rules until all legitimate clients are migrated.
- Do not create privileged credentials, enable billing, provision a backend, or deploy production changes without explicit owner approval.

No production data, credentials, IAM settings, billing, application code, Firestore rules, or deployments were changed by this audit.
