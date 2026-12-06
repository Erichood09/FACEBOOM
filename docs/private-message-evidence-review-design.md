# Private-message moderation evidence review design

Status: design only — not deployed and not an authorization to access private messages.

## Current privacy boundary

Private conversations are readable only by their two active participants. Firestore rules do not grant moderator claims access to conversation documents or message subcollections. A message report records the conversation ID and message ID, but the report itself does not grant access to the message body. Keep this boundary intact.

## Proposed review flow

1. A member reports a specific message from inside a conversation. The report must identify one existing message, its conversation, the reporter, and the message sender.
2. The moderator opens that exact report in Safety & Moderation and chooses an explicit action such as **View reported message**. Merely opening the queue must not retrieve message content.
3. The client sends the report ID to a trusted server endpoint with the moderator's Firebase ID token. It must not send a client-selected conversation ID or message ID as authority.
4. The server verifies the Firebase token, project audience/issuer, expiry, moderator custom claim, and current account status from trusted server-side data. A moderator claim on a suspended or banned account must not authorize access.
5. The server loads the report by ID and validates all relationships server-side: report type is message; report is still eligible for review; conversation exists; the message exists; the reporter is a participant; the reported target is the message sender; and the message ID belongs to the conversation in the report.
6. The server records an append-only evidence-access event before returning evidence. Record moderator UID, report ID, conversation ID, message ID, timestamp, outcome, and a request/correlation ID. Never put message text in access logs.
7. Return only the single reported message and the minimum context necessary to interpret it (sender display name and timestamp). Do not return the conversation history, other messages, attachments, inbox summaries, or participant profile fields.
8. The UI shows a clear privacy notice and the report reason. The moderator can then add a private case note and take an appropriate moderation action. A report is an allegation, not proof.

## Required server controls

- Use a dedicated, authenticated server endpoint; never expose service-account credentials or privileged Firestore access in Vite/client code.
- Prefer a Firebase Admin SDK backend (for example, a callable HTTPS Cloud Function) if the project owner explicitly approves the required billing plan and estimated cost. A separately deployed Cloudflare Worker is an alternative only after its Firebase token verification, service-credential handling, Firestore REST access, secret rotation, and audit-write behavior are independently reviewed.
- The endpoint must use POST, accept only a report ID, reject unknown fields, enforce a small request-size limit, and use exact production-origin CORS allowlisting as a browser control (not as authentication).
- Enforce per-moderator rate limits and a short response timeout. Do not cache responses. Return generic errors to clients; retain detailed security diagnostics server-side without message bodies.
- Make the audit write mandatory: if it cannot be persisted, do not return the message body.
- Keep evidence-access records append-only and readable only by authorized security administrators. Ordinary moderators must not be able to edit/delete access logs or inspect other moderators' unrestricted access history.
- Define evidence retention, deletion behavior, moderator confidentiality obligations, and member-facing privacy disclosures before launch.
- If a report is withdrawn, dismissed, resolved, or its message no longer exists, apply an explicit policy and return no evidence unless the case is still eligible under that policy.

## Security tests required before implementation

- Unauthenticated, non-moderator, suspended, and banned callers are denied.
- A forged moderator claim without a valid signed token is denied.
- A moderator cannot request a message by supplying arbitrary conversation/message IDs; the endpoint accepts only a report ID.
- A report for a post/account/story/comment cannot be used to retrieve a message.
- A reporter who is not a participant, a mismatched target UID, a mismatched conversation, or a mismatched message ID is denied.
- A moderator cannot retrieve a second message or surrounding conversation history.
- A report that is ineligible under the documented status policy returns no content.
- The audit event is written for every authorized access and denied attempts are recorded where safely possible; audit failure prevents content release.
- Audit records cannot be edited or deleted by moderators or ordinary members.
- Rate limits, CORS behavior, malformed requests, token expiry, token revocation/account suspension, and service-secret rotation are tested.
- Existing Firestore rules tests continue to prove that moderators cannot read conversations/messages directly.

## Deployment and cost gate

No backend has been deployed for this feature. Do not enable Firebase billing, create a paid Cloud Function, add a service-account secret, or change private-message Firestore rules without the owner's explicit approval. First compare the cost and operational requirements of a Firebase Admin backend with a separately deployed Worker. Keep the current participant-only Firestore access rules until a reviewed endpoint and its tests are ready.

## Current implementation status

- Reporting a specific message is supported.
- Moderators can see the report metadata and a warning that private message content is not exposed.
- Private moderator case notes and append-only moderation action history are implemented.
- Moderator access to private message bodies is intentionally not implemented pending the controls above.
