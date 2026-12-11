# Block privacy backend security and deployment review

Status: design review only; no backend, secrets, IAM roles, billing, Firestore rules, or deployment changed  
Reviewed: 2026-12-06

## Executive finding

The existing `workers/livekit-token` Worker is useful evidence that FACEBOOM can verify Firebase ID tokens at the Cloudflare edge, but it is not a ready-made trusted Firestore read service.

It verifies Firebase ID tokens with Google's Secure Token JWK set and then calls the Firestore REST API using the same member ID token. Those Firestore calls remain subject to that member's Firestore Security Rules. This is appropriate for its current LiveKit flow, but it cannot provide a durable security boundary after broad browser list queries are denied: the Worker would be denied by the same rules if it continued using the member token.

A block-privacy service that must read across members' records and filter before returning data needs a separate trusted server identity with narrowly scoped Firestore read access. Firestore IAM authorizes that identity; the service must still perform all member-level visibility checks itself because privileged server SDK/REST access does not enforce client Firestore Security Rules.

## Hosting options

### Option A — Cloudflare Worker with a dedicated Google service account

This is compatible with the existing Cloudflare deployment approach and avoids requiring Firebase Cloud Functions. The Worker would:

1. Verify the caller's Firebase ID token (issuer, audience, signature, expiry and subject).
2. Derive the caller UID only from the verified token.
3. Obtain a Google OAuth access token using a dedicated service account.
4. Read Firestore through the REST API using that service account.
5. Check the caller's current account status, block and blockedBy relationships, content audience, and friendship relationships.
6. Return only minimal authorized results.

**Credential and IAM requirements**

- Create a dedicated service account for this service only, not reuse the broad Firebase Admin SDK deployment account.
- Grant only the minimum read-only Firestore IAM role required (evaluate `roles/datastore.viewer` against the actual Firestore operations before granting).
- Store its private key only as a Cloudflare Worker secret. Never put it in Vite variables, browser bundles, source files, repository config, logs, or ordinary Worker vars.
- Configure secret injection through a protected GitHub Actions deployment step or an approved secure provisioning process. The secret must not be printed in CI logs.
- Rotate the key and define an incident-revocation procedure. Keep production and test credentials separate.
- Restrict the Worker to the production Firebase project initially; add the test project only with a separate test identity and explicit environment configuration.
- Add an independent deployment job and tests. The current workflow deploys only the LiveKit Worker to Cloudflare; it does not deploy this service.

**Risks and operational work**

The Worker must safely create and sign a service-account JWT assertion, exchange it for a short-lived Google OAuth token, cache that token only in isolate memory where appropriate, and refresh it before expiry. It must handle key rotation, Google API failures, token exchange failures, Firestore pagination, rate limits, and bounded query costs. Do not reuse the LiveKit Worker's member-token Firestore helper as if it were privileged access.

### Option B — Firebase Cloud Functions with the Admin SDK

A Cloud Function can use the Admin SDK and its attached service identity to read Firestore without embedding a private key in application code. It is the more direct Firebase-native implementation.

**Requirements and risks**

- Confirm the project's billing plan and whether deploying the selected Functions runtime requires enabling Blaze billing.
- Configure a dedicated runtime service account with read-only Firestore permissions; do not default to a broad Editor or Firebase Admin role.
- Define function region, concurrency, memory, timeout, logging, monitoring, rate limiting, and abuse controls.
- Keep the same API contract and member-level authorization checks as Option A.
- Confirm expected request and read volume and cost before production deployment.

### Comparison

| Consideration | Cloudflare Worker | Firebase Cloud Function |
|---|---|---|
| Existing FACEBOOM deployment | Existing Cloudflare deployment credentials and workflow pattern are present | No Functions deployment pipeline currently exists |
| Firebase ID token verification | Existing LiveKit Worker demonstrates a `jose` pattern | Admin SDK can verify ID tokens |
| Privileged Firestore access | Requires Google OAuth service-account flow and private key secret | Admin SDK with attached runtime identity |
| IAM | Dedicated read-only service account required | Dedicated read-only runtime identity required |
| Billing decision | Check Cloudflare plan/usage and Google API usage; no assumption of zero cost | Confirm Firebase/Google Cloud billing requirements before enabling |
| Main operational burden | OAuth signing/token lifecycle, key rotation, Worker deployment | Functions deployment, runtime identity, region, scaling and billing |
| Firestore Security Rules | Bypassed by privileged service identity; service must enforce authorization | Bypassed by Admin SDK; function must enforce authorization |

## Recommended path

Cloudflare Worker is a reasonable candidate because FACEBOOM already deploys Workers, but it is not automatically cheaper or safer. The dedicated service-account key and Google OAuth token lifecycle are material security responsibilities. Firebase Functions is simpler on the Firebase side but may require a billing-plan change.

Do not select a provider based only on the existence of the LiveKit Worker. The owner must approve the hosting provider, billing implications, privileged identity, secret storage and operational ownership before implementation or provisioning.

## Required implementation gates

No implementation may proceed to production until all gates are met:

1. **Provider and cost approval:** document the selected host, required plan, expected charges, quotas and budget alerts.
2. **Identity approval:** approve a dedicated service account and exact read-only IAM permissions. Never reuse the broad deployment service account.
3. **Secret approval:** approve where the service-account private key is stored, who can rotate it, and how it is revoked.
4. **Service tests:** verify token validation, account status, both block directions, all audience rules, pagination, fail-closed behavior, rate limiting and no-store responses.
5. **Client migration:** move directory, public feed and comment reads to the service while retaining the current UI behavior.
6. **Rules migration:** only after all browser bypass paths are removed, deny the broad client list queries and deploy the client/rules together.
7. **Production verification:** test two real accounts in both block directions, including direct Firestore bypass attempts, block/unblock, refresh and large block lists.

## Explicit non-authorization

A general request to continue FACEBOOM work does not authorize:
- enabling Firebase billing or attaching a payment method;
- creating a paid Cloudflare plan or other paid resource;
- creating or granting IAM roles to a service account;
- generating, uploading, or storing privileged credentials;
- deploying a new backend or changing production Firestore rules.

These actions require explicit owner approval after the exact costs, permissions and secret-handling plan are presented.
