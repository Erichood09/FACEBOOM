# Moderator report status transition UI audit

## Finding: closed reports expose an invalid “Mark reviewing” action

### Evidence

- `src/ModeratorPanel.jsx` renders the “Mark reviewing” button for each report and disables it only when `report.status === 'reviewing'`.
- Therefore reports already in `resolved` or `dismissed` state still show an enabled “Mark reviewing” button.
- The handler calls `updateReport(report, 'reviewing')`, which writes a new moderation action and attempts to change the report status.
- `firestore.rules` permits the transition to `reviewing` only when the existing report status is `open`.
- As a result, clicking the enabled action on a resolved or dismissed report is rejected by Firestore. The UI then shows the generic “Unable to update the report” error.

### Impact

This is a moderator workflow defect rather than a bypass of the database rules. It presents an action that cannot succeed and gives moderators an avoidable error. The rules correctly reject the invalid transition.

### Recommended correction

- Disable “Mark reviewing” unless the current report status is exactly `open`.
- Keep “Reopen report” as the explicit path from `reviewing`, `resolved`, or `dismissed` back to `open`.
- After reopening, allow “Mark reviewing” as a separate, auditable transition.
- Add UI and Firestore rules tests covering:
  - `open -> reviewing` succeeds.
  - `reviewing -> resolved` and `reviewing -> dismissed` succeed.
  - `resolved -> reviewing` and `dismissed -> reviewing` are not offered by the UI and remain rejected by rules.
  - `resolved/dismissed -> open` succeeds only through the audited reopen transition.
  - Repeated clicks do not create duplicate or misleading audit entries.

### Scope and safety

This review is documentation-only. No application code, Firestore rules, production data, credentials, billing, IAM, or deployment were changed. The proposed UI correction and regression tests have not been implemented or executed.
