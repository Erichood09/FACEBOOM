# FACEBOOM Project Continuity Checkpoint

Last updated: 2026-12-09 (updated after PR #339 production deployment)

This file is the durable handoff record for ongoing FACEBOOM work. Update it when meaningful work is merged, tested, deployed, or found to require authorization. Treat GitHub `main`, merged pull requests, and successful Actions runs as the source of truth. A feature is not "deployed" until the production workflow has completed successfully.

## Project

- Repository: https://github.com/Erichood09/FACEBOOM
- Production website: https://faceboom-46273.web.app/
- Product: web-only social network; no app-store release.
- Main Firebase project: `faceboom-46273`.
- LiveKit token Worker: `faceboom-live-token.rolanderic087.workers.dev`.
- LiveKit WebSocket: `wss://faceboom-ihj6albn.livekit.cloud`.
- Cloudinary cloud: `r6henkj9`; unsigned upload preset: `faceboom_upload`; folder: `faceboom`.
- Support email: `faceboom.support@gmail.com`.

## Working agreement

- Continue from the latest state; do not repeat already merged features.
- Prefer complete, tested PRs and verify production Actions before claiming deployment.
- Keep user-facing progress concise and only ask for user action when genuinely required.
- Do not claim access to the user's local computer or browser.
- Do not change Firebase IAM, introduce Firebase Admin credentials/secrets, deploy privileged backend services, or change security architecture requiring trusted credentials without explicit approval.
- Do not implement paid Live gifts, creator payouts, or money movement without an approved secure backend/payment design.
- FACEBOOM may offer familiar creator/live functionality, but keep FACEBOOM branding and original UI rather than copying TikTok trademarks/assets.
- OBS overlays are Browser Sources. FACEBOOM currently uses LiveKit camera/microphone publishing; do not claim native OBS RTMP ingest. OBS Virtual Camera can be selected as the camera input.

## Latest completed work (2026-12-09)

### PR #339 — Live Q&A inbox counts, empty states and accessibility
- PR: https://github.com/Erichood09/FACEBOOM/pull/339
- Branch: `feature/live-qna-inbox-empty-state`
- Head SHA: `f180361b78e2b83dcd9e5036cc2aba2b4f020941`
- Squash merge commit: `916cb157b2bd09958613ae116f9355e7fd1452cf`
- Pull-request build run `48387221114`: success.
- Production run `48388307200`: **success**. Build, Firebase rules/indexes and Hosting, and Cloudflare LiveKit Worker all completed successfully.
- Host inbox now distinguishes open questions from the latest recent questions (bounded listener of 30), labels the recent count accurately, exposes filter state with `aria-pressed`, announces list updates politely, and explains when no open questions remain while closed questions exist.
- No Firestore schema/rules, privileged backend, or payment changes.

### PR #337 — Live Q&A host inbox filter
- PR: https://github.com/Erichood09/FACEBOOM/pull/337
- Branch: `feature/live-qna-host-inbox-filter`
- Head SHA: `6c12752af11b7fe78cd3d472beea2c6a97c79aac`
- Squash merge commit: `da1b49ca7de93e62d6fd5cb65235c7ae4f291cba`
- Build run `48384552841`: success.
- Lockfile run `48384552787`: success.
- Adds a host-only filter between open questions and all recent questions; defaults to open questions; pinned questions retain priority. Viewer behavior is unchanged. Client-side presentation filter only; no Firestore schema/rules or privileged backend change.
- Production deployment run `48385364220`: **success**. Build, Firebase rules/indexes and Hosting, and Cloudflare LiveKit Worker completed successfully.

### PR #336 — Live discovery search and category filters
- PR: https://github.com/Erichood09/FACEBOOM/pull/336
- Branch: `feature/live-discovery-search-filters`
- Head SHA: `2c02aea0c1461484dfe9b3ae84397dc75ac2d25b`
- Merge commit: `7cf4e310a7a9313a67090c3711888e3e6916ecd0`
- Production run `48384336774`: **success**. Build, Cloudflare LiveKit Worker deployment, Firebase rules/indexes and Hosting all completed successfully.
- Search by creator/title; category filter; stale/ended/future/own streams excluded; recent heartbeat ordering; no-results state.
- Tests cover search, category, invalid/stale stream handling and ordering.

### PR #333 — Live connection quality
- Merged; production run `48380632456` completed successfully.
- LiveKit connection-quality/reconnect status indicators. Quality reflects LiveKit signal, not a direct internet speed test.

### PR #332 — Live broadcast duration
- Merged; tests cover timestamp formats and invalid timestamps. Displays elapsed live duration and cleans up interval.

### PRs #331, #330, #329 — OBS alert previews and animated heart alerts
- Merged and deployed; PR #331 production run `48377722313` success.
- Preview supports comment, gift, new viewer and heart examples; preview mode does not write Firestore events or notify viewers.
- Heart alerts are animated and sent through the private overlay event feed.

### PR #325 — Free animated OBS overlays
- Merged and deployed; production run `48369126505` success.
- Themes: Neon Pulse, Ocean Glow, Sunset Motion; lower-third, animated frame and vertical layouts; editable creator name/live title; preview and copyable Browser Source URL; transparent animation and reduced-motion support.

## Live features already merged — do not rebuild

- TikTok-inspired vertical, immersive full-screen Live room (FACEBOOM branding).
- Live camera/microphone preview and device selection before going live.
- Front/rear camera switch, guest camera/mic controls, viewer sound and volume.
- Optional Live cover image upload (Cloudinary, 5 MB limit).
- Live categories: Talk, Music, Gaming, Education, Lifestyle, Entertainment, Sports, Other.
- Live sharing with Web Share API and clipboard fallback.
- Guest requests, pinned comments, report form and existing moderation tools.
- Live Q&A submit/open/pause/pin/answer/dismiss; listener bounded to latest 30 questions.
- Live polls with 2–4 options, one vote per viewer, live totals/percentages and host close.
- Double-tap mobile hearts and desktop double-click hearts.
- Live connection quality and elapsed broadcast duration.
- OBS Browser Source overlays and alert previews described above.
- Live discovery search/categories from PR #336.
- Host open-question inbox filter from PR #337.
- Accurate Q&A recent/open counts, clearer empty states and live-list accessibility from PR #339.

## Other completed project work — avoid duplication

- Profile/cover photo crop and positioning, including real canvas crop before Cloudinary upload; square/circle profile and 2.63:1 cover geometry; zoom/position controls and reset.
- Facebook Lite-inspired profile and cover presentation.
- Friends list pagination, Messenger inbox pagination, pending-only friend request listeners.
- Messenger block gate and notification deep-link to exact conversation.
- Atomic block and friend-request cleanup; fail-closed block-list behavior; full client-side filtering beyond Firestore `not-in` limit.
- Privacy audience options and safeguards against overwriting settings when load fails.
- Story reaction/viewer bounded reads, expiry tray refresh, and related audits.
- Firestore security rules and tests for existing flows; LiveKit Worker request guard and account-status checks.
- Flutterwave wallet test-mode verification/idempotency protections; Live payments remain disabled.

## Known risks and work not yet approved

1. **Trusted backend privacy work is awaiting explicit authorization.** Public-profile directory, public-post/comment queries, Story list expiry, and Live metadata list-read controls have identified risks where client-side filters are not security boundaries. A previous approach to enforce Story expiry in list rules failed emulator testing; do not repeat it.
2. The user was asked whether they authorize a trusted Cloudflare Worker using Firebase Admin credentials, including secret configuration and Firebase permissions. No explicit yes/no approval was received. "Move on" is not authorization.
3. Unread notification and post-like listeners need trusted aggregate counters before safe bounding; do not cap them arbitrarily because that undercounts.
4. Story and home-feed fanout scales with friend count; do not add arbitrary friend caps.
5. Active Status, tag review, and email/phone discovery are not fully implemented; do not present inactive settings as working features.
6. Cloudinary orphan cleanup needs a supported trusted delete workflow; unsigned upload preset has not been confirmed to return delete tokens.
7. Live comments are append-only under current rules. Do not add a client delete action unless the security model/rules/tests are deliberately changed.
8. LiveKit is the current transport; OBS overlay is not native RTMP ingest.
9. Live gift/creator payout/money movement remains disabled pending secure backend and explicit approval.

## Next actions

1. PR #337 and PR #339 production workflows are verified successful; continue monitoring current main workflows for any later changes.
2. Continue a non-privileged Live UX/accessibility/mobile reliability review. Avoid duplicating existing functionality.
3. Add regression tests with every meaningful change; inspect security rules before touching data access.
4. Keep this checkpoint updated with PR numbers, commit SHAs, test runs, deployment run IDs and any new authorization blockers.
5. Before a new conversation, read this file and check the latest GitHub main branch/workflows; newer repository state supersedes this checkpoint.

## Environment notes (only if the user needs local steps)

- Windows PowerShell project path previously reported: `C:\Users\MacBook Pro\Downloads\FACEBOOM-UPDATED\FACEBOOM`.
- Node `v26.13.0`; npm `11.20.0`; Vite `8.3.6`.
- Use `npm.cmd` in PowerShell because script execution blocked `npm`.
