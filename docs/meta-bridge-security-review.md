# Meta bridge security review

Status: review findings only. This Worker is not approved for deployment or production use.

Reviewed branch: `web-release-hardening`.

## Required fixes before any deployment

1. **Re-check current moderator/account status on every API request.** `authenticateModerator` currently trusts the `moderator` custom claim in the Firebase ID token but does not read the current account record. A previously issued token can therefore continue to pass this check after the account is suspended or banned, until the token expires or its claims are refreshed. Verify the UID from the signed token against trusted current account state and deny inactive, suspended, or banned accounts. Do not accept a UID or role supplied in the request body.

2. **Bind every webhook event to the configured Page ID.** `handleWebhook` verifies the app signature, but does not compare `entry.id` / `event.recipient.id` with `META_PAGE_ID`. The Worker has a single configured Page identity, yet it stores events from any Page delivered to the app's webhook. Reject entries and messaging events that do not belong to the configured Page before writing to D1. Apply the same check to Page comment changes.

3. **Enforce Page identity in stored records and queries.** The D1 schema currently keys conversations by PSID and comments by comment ID, without a Page ID column. If the app is subscribed to more than one Page, records can collide or be mixed. Either enforce a strict single-Page invariant at ingestion and configuration time, or include Page ID in the schema keys and every read/write query.

4. **Validate the Meta messaging policy at send time.** The message endpoint accepts any valid-looking PSID and text and calls the Send API. It does not verify that the recipient has an eligible conversation state or that the requested message type is allowed by the current Meta messaging window and policy. Enforce the current Meta policy server-side and surface policy rejections without treating them as transient errors.

5. **Add abuse controls and request validation.** Add body-size limits, bounded JSON parsing, rate limits for inbox reads and outbound replies, and stricter validation of unknown fields. A moderator claim alone should not permit unbounded automated access or sending.

6. **Make moderator access auditable.** Record moderator UID, operation, Page-scoped conversation/comment ID, timestamp, outcome, and a correlation ID for each inbox read and outbound reply. Do not log message text or access tokens. Define retention and access policy for the D1 message/comment content.

## Verification required

- Tests for missing, invalid, wrong-Page and multi-Page webhook entries.
- Tests proving suspended/banned moderators are denied even with an unexpired token containing the moderator claim.
- Tests for invalid recipient, disallowed messaging window, rate limiting, oversized request bodies, and malformed JSON.
- Tests proving all reads and writes are scoped to the configured Page.
- Tests proving audit failure prevents a privileged read or send from being treated as successful.

## Deployment boundary

Do not create or populate the D1 database, configure Meta app secrets/Page tokens, subscribe a production Page webhook, deploy this Worker, or enable paid services as part of this review. Those actions require separate owner approval and a completed Meta permissions/App Review assessment.
