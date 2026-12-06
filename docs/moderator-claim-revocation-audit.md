# Moderator custom-claim revocation and session freshness

## Scope and source evidence

Reviewed current `main`:

- `src/App.jsx` authentication listener and moderator-claim effect.
- `firestore.rules` global `isModerator()` helper and moderator-only collection rules.

This is a source-level audit. It does not establish how the Firebase custom claim is administered outside this repository.

## Finding: moderator authorization is based on the claim in the caller's current ID token

The Firestore rules define `isModerator()` as an active account plus `request.auth.token.moderator == true`. Moderator-only report, appeal, case-note and moderation-action operations rely on this token claim.

In `src/App.jsx`, the moderator UI state is loaded by calling `getIdTokenResult(user, true)` when the `user` object changes. The code does not subscribe to `onIdTokenChanged` or periodically re-check the claim while the same user session remains active.

If an administrator removes the moderator custom claim, a previously issued ID token can continue carrying the old claim until the client obtains a refreshed token. The UI can also continue displaying moderator controls because its claim check is not re-run merely because the claim was changed server-side. The Firestore rules will continue to authorize requests made with a token that still contains the claim.

This is a token-freshness/revocation gap, not proof that the current deployment has an exposed moderator-management screen. The reviewed files do not show a moderator-role revocation workflow.

## Recommended controls

1. Define an owner-controlled, auditable moderator grant/revoke process; do not let ordinary moderators grant themselves claims.
2. On role removal, revoke the user's refresh tokens as part of the trusted administrative workflow, and ensure clients refresh/re-authenticate promptly.
3. Subscribe the UI to Firebase Auth token changes (for example, `onIdTokenChanged`) and recompute moderator UI state from the refreshed token. Clear moderator-only UI state immediately on sign-out or when the claim is absent.
4. Treat UI hiding as presentation only. Keep all authorization in Firestore rules and trusted endpoints.
5. For high-risk moderation operations, consider a server-side role check against a current trusted role record, so authorization is not dependent solely on a potentially stale custom claim.
6. Document expected revocation latency and an emergency procedure for a compromised moderator account.

## Regression tests

- Moderator with current claim can access moderator-only reads and writes.
- After the trusted role is removed and refresh tokens are revoked, a newly refreshed/re-authenticated token without the claim is denied.
- An active non-moderator cannot access reports queue, private case notes, appeal notes, or moderation actions.
- Suspended/banned moderator remains denied regardless of claim.
- UI reacts to token refresh: moderator controls disappear when claim is removed and reappear only after a trusted claim is granted and token refreshed.
- A stale token scenario is explicitly documented/tested at the integration layer; do not assume changing a custom claim retroactively changes an already-issued JWT.

## Release boundary

No role claims were changed, no users were modified, and no credentials, IAM, billing, runtime code, Firestore rules, or production deployment were changed by this review. Implementing a trusted role-management/revocation workflow requires a separate reviewed change and explicit owner approval for any privileged credentials or backend deployment.
