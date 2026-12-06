# FACEBOOM settings functionality audit

**Audit date:** 2026-12-06  
**Scope:** Source review of `src/SettingsPanel.jsx`, `src/App.jsx`, `src/StoriesTray.jsx`, `src/FriendsPanel.jsx`, `src/MessagesPanel.jsx`, `src/NotificationsPanel.jsx`, and `firestore.rules`.

This is a source-level audit, not a complete end-to-end production test. It records which settings are wired to current application or Firestore behavior and which controls are explicitly unavailable.

## Controls with enforcement or application behavior

- **Future-post audience:** The post creation/edit paths read the saved `futurePosts` preference. The Settings screen correctly explains that changing it does not retroactively change previously published posts. The current Friends-of-friends option has the same effective reach as Friends.
- **Story audience:** Story creation reads `storyAudience`; Firestore rules independently check story visibility and expiry. The Settings screen explains the current Friends-of-friends limitation.
- **Profile details:** The app reads `profileDetails` when loading profile detail data. This preference applies to the country and bio fields described in Settings; it is not a claim that every profile field is private.
- **Who can send friend requests:** Firestore rules check the recipient's setting when a request is created. The UI offers Everyone or No one. Friends-of-friends matching is not implemented; legacy non-Everyone values are migrated in memory to the safer No one choice.
- **Who can start a private conversation:** Firestore rules check `whoCanMessage` before a new conversation is created. The UI accurately describes this as controlling who may start a new conversation. This does not imply that changing the preference deletes existing conversations.
- **Read receipts:** The message client reads the recipient's `readReceipts` preference before writing read timestamps, and Firestore rules independently enforce the recipient's preference.
- **In-app notification preferences:** Firestore rules gate creation of friend-request/acceptance, message, post-like, post-comment, and Story-reaction notifications according to the recipient's settings. The source has corresponding notification creation paths in the friend, message, post, and Story flows. Disabling an alert does not prevent the underlying friend action, message, post, or reaction.

## Controls explicitly unavailable in the current UI

The following controls are disabled in `SettingsPanel.jsx`, with explanatory text. They should not be described as working privacy protections:

- Tagged-post audience and review of posts/tags: tagged-post review and tag approval are not implemented.
- Who can post on a member's timeline: visitor posts on profiles are not supported.
- Email and phone lookup: email/phone-based member discovery is not supported; the directory does not expose those values.
- External search-engine profile linking: member-profile indexing is not configured.
- Active/online status: online presence is not implemented.

The settings document still contains defaults for these disabled controls for schema compatibility. A stored value is not proof that the corresponding feature is implemented.

## Important interpretation limits

- A setting that controls who may start a new conversation does not by itself control existing conversation history.
- Read-receipt preference controls writing `readAt`; it does not hide message delivery or message content.
- Notification preferences control in-app notification records; they are not push-notification or email preferences.
- Settings are not a substitute for Firestore access rules. Privacy-sensitive reads must be enforced at the database or trusted backend boundary, not only by hiding UI.
- The known collection-query block-privacy gaps remain separate and unresolved. See `docs/blocking-privacy-remediation-design.md`.

## Recommended release checks

- Exercise each enabled setting with two test accounts and verify both the UI outcome and Firestore denial/allow behavior.
- Confirm legacy values migrate safely and do not unexpectedly broaden access.
- Keep unsupported controls disabled until their full client and backend behavior exists.
- Re-audit this document whenever a setting or its enforcement path changes.
