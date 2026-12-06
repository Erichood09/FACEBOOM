# FACEBOOM

FACEBOOM is a React 19 + Vite social web application using Firebase Authentication, Cloud Firestore and Cloudinary.

## Current production website

https://faceboom-46273.web.app

## Features in the current web application

- Email/password registration, login and password reset
- Member profiles with profile and cover photos
- Text, photo and video posts
- Likes, reactions, comments and threaded replies
- Friend discovery, requests and friend lists
- One-to-one private messaging
- Reporting and blocking controls
- Private in-app notifications
- Moderator report queue with status filters/search, verified report-to-content ownership, Story reporting, private append-only case notes, reasoned warnings, temporary/permanent account restrictions, reinstatement, member appeals and paginated append-only moderation history
- Moderator warning on private-message reports: moderators do not receive unrestricted access to private conversations or message content
- Share links and invitation links
- Live video features powered by LiveKit
- Progressive Web App manifest for supported browsers to install the website

## Local development

Requirements: Node.js 24 or newer and Java 21 for Firestore Emulator tests.

```bash
npm install
npm run dev
```

## Verification

```bash
npm run test:rules
npm run build
```

The Firestore rules tests run against the Firestore Emulator. Worker checks run separately in their respective folders in GitHub Actions. These automated checks do not exercise every UI path or replace production end-to-end testing.

## Deployment

A push to `main` starts the GitHub Actions workflow in `.github/workflows/build.yml`. The build job:

1. Installs the app dependencies.
2. Checks the profile migration script syntax.
3. Runs the Firestore security-rules test suite.
4. Validates the LiveKit token Worker.
5. Runs the Flutterwave payment Worker tests in test mode.
6. Builds the production web application.
7. On pushes to `main`, runs the legacy public-profile migration before publishing the updated Firestore rules.
8. Deploys Firestore security rules and composite indexes.
9. Deploys Firebase Hosting.

After the build job succeeds on `main`, a separate job deploys the LiveKit token Worker to Cloudflare. Pull requests build against the configured test Firebase project; an optional Hosting preview is created only when the pull request has the `deploy-preview` label.

**Payment Worker status:** the workflow currently installs and tests `workers/flutterwave-payments`; it does not deploy that Worker. Do not treat the payment backend as production-deployed based only on a successful build workflow.

### GitHub Actions configuration

Required repository secrets:

- `FIREBASE_SERVICE_ACCOUNT_FACEBOOM_46273` — service-account JSON used for the profile migration, Firestore Rules API, Firestore indexes API and Firebase Hosting deployment.
- `CLOUDFLARE_API_TOKEN` — token authorized to deploy the LiveKit token Worker.
- `CLOUDFLARE_ACCOUNT_ID` — Cloudflare account ID used by Wrangler.

Repository variables used by the production build include:

- `VITE_LIVEKIT_TOKEN_URL`
- `VITE_LIVEKIT_WS_URL`
- `VITE_FLUTTERWAVE_API_URL`

The LiveKit Worker also needs its runtime environment variables/secrets configured in Cloudflare. Keep LiveKit API secrets and payment-provider secrets out of Vite variables, source files and Git history. Never commit service-account JSON or Cloudinary API secrets.

The Firebase service account must have the permissions required for the migration and the Firestore Rules, Firestore indexes and Hosting deployment APIs. The Cloudflare token should be restricted to the account and Workers Scripts permissions needed for this deployment.

## Important launch limitations

FACEBOOM is currently a web app/PWA, not a signed Android App Bundle or iOS application.

- Complete account deletion is not implemented. A safe implementation needs a trusted backend to coordinate Firebase Authentication, Firestore relationships/messages and Cloudinary asset deletion.
- Blocking has meaningful protections, but collection-query privacy is not yet complete for every data path or for arbitrarily large block lists.
- Moderators cannot directly open private conversations or private-message content. A report is not proof of misconduct; any future evidence-review capability must use a narrowly scoped trusted backend with an audit trail rather than broad moderator access to message collections.
- Moderator access must be provisioned by a trusted administrator using Firebase Admin SDK; a normal user cannot self-assign the moderator claim.
- The Flutterwave payment Worker is tested in CI but is not deployed by the current workflow. Do not accept live payments until its production deployment, webhook verification, reconciliation and operational controls are completed.
- Legal documents are owner-review drafts. They contain owner-specific decisions and must not be published until the legal publisher name, contact details, age policy, retention practices and effective date are verified.
- Terms and Community Guidelines acceptance is not yet enforced in the application.
- Native store packaging, store listing assets, age rating, data-safety disclosures and real-device release testing remain outstanding.

Do not represent the project as ready for Google Play or the Apple App Store until the release gates in `APP_STORE_READINESS.md` are complete.
