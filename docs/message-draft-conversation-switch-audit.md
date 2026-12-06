# Private-message draft isolation audit

## Finding: an unsent message draft carries over when switching conversations

### Evidence

In `src/MessagesPanel.jsx`, the message composer is controlled by the component-level `draft` state. The `openPerson(person)` handler changes `selectedPerson`, clears the loaded `messages`, and clears the error, but does not clear or otherwise associate `draft` with the selected conversation.

The same composer is rendered for the newly selected conversation and its Send handler uses the current `selectedPerson.uid`. Consequently, text typed while one conversation was selected remains in the composer after selecting a different person.

The blocked-member effect also clears the selected person and messages but does not clear the draft.

### Impact

A member can start writing a message to one person, switch conversations, and unintentionally send the unsent text to the newly selected person. This is a message-targeting and user-experience risk. The current send handler still applies normal block and Firestore authorization checks; the issue is that the user may not notice the recipient changed while the old draft remained.

### Recommended correction

- Clear the composer draft whenever the selected conversation changes, including when the selected member becomes blocked or the conversation is closed.
- Alternatively, maintain drafts keyed by recipient/conversation ID and restore only the draft belonging to the selected conversation.
- Make the current recipient prominent beside the composer/send action so the destination is unambiguous.
- Add component tests: type a draft for member A, switch to member B, verify A's draft is not sent to B; verify intended per-conversation draft restoration if implemented; verify block/close transitions.

### Scope and safety

This is a source-level finding, not a browser reproduction. This review is documentation-only. No application code, Firestore rules, production data, credentials, billing, IAM, or deployment were changed. No tests were run.
