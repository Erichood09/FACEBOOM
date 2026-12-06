# Reciprocal friend-request race and stale pending audit

## Finding: opposite-direction requests can remain pending after one request is accepted

### Evidence

In `src/FriendsPanel.jsx`, `sendRequest(person)` uses a directional document ID: `${user.uid}_${person.uid}`. The Firestore create rule validates the sender, recipient, request preference, and block state, but does not check whether the reverse-direction request document already exists.

Therefore, if member A sends a request to member B while B sends a request to A before either is accepted, both documents can be created:
- `A_B` with A as sender and B as recipient.
- `B_A` with B as sender and A as recipient.

The accept flow in `acceptRequest(request)` updates only the request being accepted and creates both friendship records in the same batch. It does not find or remove the reverse-direction pending request. The pending request can therefore remain in the recipient's Requests UI after the two members are already friends.

The friend-request listeners in `FriendsPanel.jsx` filter by `status === 'pending'`; they do not hide pending requests whose participants have since become friends.

### Impact

This can leave an obsolete incoming or outgoing request visible after friendship is established. The second member may attempt to accept or respond to a request that is no longer meaningful. The existing friendship and block rules still govern access; this finding concerns state consistency and confusing UI, not a demonstrated authorization bypass.

### Recommended correction

- Prevent creation of a directional request when the reverse-direction pending request exists, using a trusted atomic operation or another design that safely handles concurrent requests.
- On acceptance, atomically transition or remove the reverse pending request as part of the same accepted-friendship operation, subject to rules that validate both participants and current block state.
- Ensure the request list suppresses stale pending requests when a confirmed friendship exists, while avoiding unbounded per-row reads.
- Add emulator tests for simultaneous opposite-direction sends, acceptance in either order, duplicate taps, request cancellation racing acceptance, block racing acceptance, and stale pending request cleanup.
- Define whether a reciprocal pending request should be auto-accepted or simply dismissed; do not silently change product behavior without a decision.

### Scope and safety

This is a source/rules review, not a concurrent emulator reproduction. Documentation only. No application code, Firestore rules, production data, credentials, billing, IAM, or deployment were changed. No tests were run.
