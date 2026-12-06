# FACEBOOM release readiness

Last reviewed: 2026-12-06  
Production site: https://faceboom-46273.web.app  
Latest verified production deployment: https://github.com/Erichood09/FACEBOOM/actions/runs/47651518217

## Current product

FACEBOOM is a React/Vite web application hosted on Firebase Hosting. It includes a Progressive Web App manifest and app icon so supported browsers can offer installation to a device home screen. This does not create a native Android or iOS binary.

Implemented web features:
- Firebase Authentication: email/password registration, login and password reset
- Firestore member profiles and public profile directory
- Profile and cover image uploads through Cloudinary
- Text, photo and video posts, likes and comments
- Friend discovery, friend requests and friends list
- One-to-one private messaging
- Reporting and blocking controls
- Moderator report queue guarded by the Firebase Auth custom claim `moderator == true`
- Share links and invitation links
- Responsive web layout and PWA manifest/icon

## Verified production release (2026-12-06)

The latest verified main-branch GitHub Actions deployment run (#567) completed successfully:
- Firestore security-rules test suite passed.
- LiveKit token Worker validation passed.
- Flutterwave payment Worker test-mode suite passed. This is a test only; the payment Worker is not deployed by this workflow.
- Vite production build passed.
- Firestore Rules API deployment passed.
- Firestore indexes deployment passed.
- Firebase Hosting live deployment passed.
- Firebase Hosting live deployment passed. The workflow's separate LiveKit token Worker deployment is not part of this run; the previously verified Worker deployment remains documented in the earlier release record.

The owner confirmed that profile editing/saving works on the live website. This confirms the reported profile-save problem is no longer reproducible in the owner's test; it does not identify the original cause.

The documentation-only private-message evidence review design (PR #143) and privacy settings functionality audit (PR #149) were merged after their automated checks passed. PR #149 records which settings are enforced and which controls remain unimplemented; it does not itself change application behavior. See `docs/settings-functionality-audit.md`. It does not implement moderator access to message bodies or change Firestore privacy rules. See `docs/private-message-evidence-review-design.md`.

This confirms that the release pipeline completed. It is not a substitute for a complete production end-to-end test across every feature and every account state.

## Remaining safety and operational release blockers

### 1. Account deletion — NOT IMPLEMENTED

A browser-only delete button would be unsafe and incomplete. Complete deletion must coordinate Firebase Authentication, private/public profiles, authored posts and nested comments/likes, comments on other members' posts, reciprocal friendship/block records, shared conversations, report retention, and Cloudinary assets.

A trusted backend is required to verify identity, perform retryable/idempotent cleanup, remove Cloudinary assets using server-side credentials, and delete the Auth account only after cleanup. Firebase Cloud Functions deployment requires Blaze billing. The owner has not approved a billing upgrade; do not enable billing or deploy a paid backend without explicit approval. See `ACCOUNT_DELETION_PLAN.md`.

### 2. Blocking privacy — PARTIALLY IMPLEMENTED; COLLECTION-QUERY EXPOSURE CONFIRMED

Direct document reads of blocked public profiles and posts are denied, and the app filters blocked authors from some feed and comment views. The rules also prevent new likes/comments on a post after either side blocks the post author, deny blocked conversation/message-history reads, and prevent blocked pairs from creating new friend requests, friendships or messages.

However, the current rules do not enforce all block relationships on collection queries:
- `publicProfiles` allows list queries for any active member without checking whether the profile owner blocked the viewer or vice versa. A directory query can therefore return a blocked member's profile document even though a direct document lookup is denied.
- `posts` allows public-audience posts in list queries without applying the block check used by direct reads. A public feed query can therefore return posts by a blocked author; the current client filters those records after retrieval.
- Post comment reads check the parent post's visibility and block relationship, but do not apply a block check between the viewer and each comment author. The client filters blocked comment authors after retrieval.

These are confirmed rule/client mismatches, not merely theoretical limitations. Do not claim that blocked members' profile, public post, or comment data is inaccessible through every Firestore collection query. Fixing this safely requires a query-compatible data-model or trusted feed/directory service, plus emulator tests that prove blocked records cannot be fetched. Do not add a broad per-document rule condition without redesigning the queries: Firestore rules are not filters, so such a change can break the entire feed or directory query.

### 3. Moderation — CORE ACCOUNT ENFORCEMENT IMPLEMENTED; OPERATIONS STILL REQUIRED

Users can submit reports; reports are private to their reporter and trusted moderators. The moderator panel supports report status updates, reasoned warnings, 24-hour/7-day/30-day suspensions, permanent bans, reinstatement, member appeals and append-only action history. Firestore Security Rules enforce account status across the main member operations, and timed suspensions expire automatically. A trusted moderator claim has been provisioned for the project; see `MODERATOR_SETUP.md` for secure administration details.

Private-message reporting is supported, but moderators do not receive general access to private conversation contents. PR #143 documents a proposed report-ID-only evidence-review flow with server-side identity/status checks, minimal disclosure, and mandatory append-only access auditing. That endpoint is NOT implemented or deployed. Keep participant-only Firestore message access intact.

Remaining work includes staffed moderation coverage, case assignment, response targets, content takedown and Cloudinary media removal, email/push notifications, and implementation of a privacy-reviewed process for reports involving private messages. A suspension or ban does not delete the Firebase Authentication identity or existing posts/media. The appeal-flow source audit also found that members receive only a submission confirmation: they cannot see a persisted member-facing appeal status or outcome, and accepted/rejected decisions do not generate a member notification. Moderators retain the internal appeal and action records, but this is not sufficient member-facing transparency. See `docs/appeal-outcome-transparency-audit.md`.

### 4. Legal pages and acceptance — NOT READY

Privacy Policy, Terms of Service and Community Guidelines are owner-review drafts, not publishable legal documents. Required owner-supplied details remain unknown:
- Verified legal publisher name
- Monitored public support/privacy contact email
- Effective date and public policy URL
- Minimum age and intended audience
- Accurate data retention, deletion and moderation practices
- Appeals and escalation process

Terms and Community Guidelines acceptance is not yet enforced before members create user-generated content. The source audit confirmed that the email/password registration handler creates the account and profile without recording legal acceptance, and the Facebook sign-in path can create or authenticate a new FACEBOOM identity through the shared auth/profile loader without an acceptance gate. There are no `termsAccepted` or `guidelinesAccepted` fields/claims in the current source search. Therefore, both registration routes must be covered by any future gate; adding a checkbox only to the email form would leave Facebook registration as a bypass. Do not publish placeholder legal documents or represent that users have accepted terms when the application has not recorded acceptance.

### 5. Mobile stores — NOT READY

The repository contains a web app/PWA only. It does not contain a signed Android App Bundle or iOS archive. Store submission still needs:
- A chosen and tested native packaging strategy
- Real-device testing on supported Android and iOS versions
- Store listing name, descriptions, screenshots, app icon and promotional assets
- Age rating, target-audience declarations and data-safety/privacy disclosures
- Stable public policy/support URLs
- Reviewer notes and test/demo account where required
- Registered and verified developer accounts

A PWA install option is not the same as native store packaging or store approval.

## Cost and privacy guardrails

The owner has not approved paid billing. Keep Firebase on the existing plan and do not add paid services, attach a payment method, or deploy a paid backend without explicit approval. Never commit Firebase service-account JSON or Cloudinary API secrets. Browser Firebase configuration is not a substitute for server-side credentials.

## Release decision

**The web application has a successful production deployment. FACEBOOM is NOT ready to be described as fully launch-ready for public app stores.** Account deletion, complete query-level block privacy, staffed moderation operations, finalized legal documents and acceptance, and native app packaging remain open.
