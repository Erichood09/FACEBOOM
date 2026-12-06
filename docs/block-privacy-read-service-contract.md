# Block-privacy trusted read service: API and authorization contract

Status: implementation contract draft; no runtime code, IAM, secrets, billing, Firestore rules, or deployment changed  
Reviewed: 2026-12-06

## Purpose and boundary

This document turns the source audits into a provider-neutral contract for a trusted, per-viewer read service. It is not permission to provision or deploy that service.

The browser must never supply an authoritative viewer UID, block list, friendship list, account status, or audience decision. The service derives the viewer UID from a verified Firebase ID token and loads current authorization facts from Firestore on the server. A client-side filter is presentation only and is not a privacy boundary.

The service must fail closed: if token verification, account status, block-state lookup, audience evaluation, or a required Firestore read fails, it must not return protected records.

## Common request and response rules

- HTTPS only; POST for collection reads that require structured filters or cursors.
- Verify Firebase ID token signature, issuer, audience, expiry, and subject. Reject revoked/invalid tokens where the chosen verification stack supports revocation checks.
- Derive the viewer UID only from the verified token subject. Reject a client-supplied UID field rather than silently trusting it.
- Re-read current account status for every request or use a documented, short-lived cache with an explicit revocation strategy. Suspended and banned accounts are denied.
- Enforce both directions of blocking: viewer blocked author OR author blocked viewer.
- Apply audience and mutual-friend checks server-side. Preserve the current conservative treatment of Friends of friends until its actual mutual-friend policy is implemented and tested.
- Bound page size (maximum 50 initially), request body size, query fan-out, execution time, and per-viewer rate.
- Use opaque, integrity-protected pagination cursors bound to viewer UID, endpoint, filters, and sort position. Reject cursor reuse by another viewer or endpoint.
- Return only fields needed by the existing UI. Never return private profile fields, private message bodies, moderator notes, or service credentials from unrelated records.
- Send `Cache-Control: no-store`; do not put protected responses in shared caches. Avoid logging tokens, message text, post bodies, or private profile details.
- Use stable generic errors for authorization failures. Do not reveal whether a blocked UID or private record exists.

## Read operations

The initial service should expose narrowly scoped operations rather than a generic Firestore path proxy.

| Operation | Input | Server-side authorization and output |
|---|---|---|
| Member directory | Search term, cursor, bounded page size | Search eligible public-profile records; exclude self where current UI does; exclude either-direction blocks; return public directory fields only. |
| Home feed | Feed filter, cursor, bounded page size | Return own posts, eligible confirmed-friend posts, and public posts after per-author block checks; apply audience rules before returning each post. |
| Post comments | Post ID, cursor | Re-check post visibility; filter each comment author against both block directions; return only allowed comment fields. |
| Post reactions | Post ID, cursor | Re-check post visibility; filter each reaction owner against both block directions; apply the owner-approved count/identity policy. |
| Story tray and reactions | Story query/cursor; story ID for reactions | Filter story authors by audience and both block directions; filter reaction owners independently; exclude expired stories. |
| Inbox summaries | Cursor | Read only the caller's inbox; exclude a conversation if either participant has blocked the other; return minimal summary fields and no message body beyond the preview the product explicitly approves. |
| Conversation messages | Conversation ID, cursor | Verify caller is a participant, both accounts are active, and neither participant has blocked the other; return messages only while authorized. |
| Notifications | Cursor and selected category | Filter actorUid against both block directions before returning; apply the agreed historical-notification policy; validate target access again when a notification is opened. |
| Shared friends list | Profile UID, cursor | Check whether the viewer may see the list owner’s friends list; independently filter each listed friend against both block directions with the viewer. |

The service must not accept arbitrary collection names, document paths, field paths, sort fields, or Firestore query fragments from the browser.

## Decisions required before implementation

The following are product-policy decisions, not safe assumptions for an engineer to make:

1. **Reaction counts:** when a reaction owner is blocked, should their reaction be removed from the visible count as well as the identity/detail list?
2. **Historical notifications:** hide blocked actors completely, retain them in a neutralized form, or preserve history while removing actor identity and disabling links?
3. **Inbox previews:** confirm that a block hides both participants' summaries and previews immediately, including old cached records.
4. **Conversation history:** confirm whether old messages become inaccessible in both directions immediately after a block, matching the current rules' intended boundary.
5. **Shared friends:** confirm that a blocked friend entry is omitted from the viewer's copy of another member's friends list.
6. **Friends of friends:** specify whether this means a true mutual-friend graph check or the current conservative confirmed-friend behavior.

## Live updates, pagination, and cache invalidation

Existing screens use Firestore listeners. A trusted service cannot preserve those listeners merely by leaving broad browser list permissions in place.

Before implementation, choose and test one update model:
- short polling with bounded conditional requests and cursors;
- a server-pushed invalidation channel that sends only record IDs/version markers, followed by an authorized read; or
- a carefully designed materialized per-viewer feed/inbox with atomic invalidation on block, unblock, friendship, audience, edit, and delete events.

Do not push protected content through an unauthenticated or broadly subscribed channel. On block/unblock, the client must clear selected conversations, cached inbox summaries, reaction/comment details, notification actor details, shared-friend entries, and pending deep-link state before refreshing. Unblocking must not resurrect stale records without a fresh authorization check.

## Required tests

### Identity and account state
- Missing, malformed, expired, wrong-project, revoked, and forged Firebase tokens are rejected.
- Client-supplied UID, block list, friend list, account status, or audience cannot override server data.
- Suspended, banned, and missing-account users are denied; expired suspensions follow the same policy as Firestore rules.

### Block matrix
For each endpoint, test A blocks B and B blocks A, with a third unrelated member C where needed. Test block creation while a screen is already open, refresh after block, unblock, and stale cursor reuse after block-state changes.

### Content-specific cases
- Public post by C with reaction/comment by A; A blocks viewer B. B may still view C's post but must not receive A's protected reaction/comment under the chosen policy.
- Public story by C with reaction by A; A blocks B. Verify both reaction identity and count policy.
- Inbox preview where either participant blocks the other; neither side receives the other-side preview.
- Historical notification from A to B, followed by either block direction; verify the selected historical policy and safe deep-link behavior.
- Visible friends list owned by C containing A; A and viewer B block in either direction; verify per-entry filtering.
- Audience changes, deleted content, expired stories, pagination boundaries, and records changing authorization between pages.

### Operational and abuse cases
- Firestore or identity-provider failures fail closed.
- Pagination cannot skip authorization checks or be replayed across users.
- Rate limits and bounded fan-out hold under large block lists and high-cardinality feeds.
- Responses are not cached; logs contain correlation IDs and outcome metadata, not tokens or protected content.
- Integration tests prove browser Firestore queries cannot bypass the service after the final rules migration.

## Rollout order

1. Approve the product decisions and hosting/cost/identity gates in `block-privacy-backend-security-review.md`.
2. Inventory every browser read and listener against the endpoint table; add tests before changing call sites.
3. Implement and test the service in a non-production environment with a dedicated test identity.
4. Migrate one surface at a time while keeping the current Firestore rules compatible.
5. Verify both block directions with two real test accounts, including open listeners and stale local state.
6. Only after all callers are migrated, tighten the affected Firestore list rules and deploy the client and rules together.
7. Monitor denied reads, service latency, read volume, errors, and cost before expanding rollout.

## Explicit safety gate

This contract does not authorize billing changes, service-account creation, IAM grants, private-key generation, secret storage, new backend deployment, production rule changes, or destructive data migration. Those require explicit owner approval after the exact provider, permissions, cost exposure, and rollback plan are presented.
