# Notification “Mark all as read” scope audit

## Finding

`src/NotificationsPanel.jsx` subscribes to only the latest 50 notification documents using `orderBy('createdAt', 'desc')` and `limit(50)`. The unread count is calculated from that in-memory 50-item window.

`markAllRead()` then batches updates only for unread items in that same window. The button is labelled “Mark all as read”, but unread notifications older than the latest 50 are neither counted nor updated. A member can therefore click the action and still have older unread notifications.

The current code has a bounded write batch, but the action's label and semantics imply account-wide coverage that the loaded data cannot provide.

## Recommended direction

- Decide whether the product action means “mark the latest 50 as read” or truly “mark every notification as read”.
- If it is latest 50, label it explicitly and make the unread count/window wording equally clear.
- If it is all notifications, implement a trusted or safely paginated operation that processes every unread document in bounded batches, with retry/error reporting and protection against notifications arriving during the operation.
- Keep a separate count strategy if the UI needs a true total unread count; do not present the latest-50 count as the account-wide total.
- Add regression tests with more than 50 notifications, including an unread item older than the current window, partial batch failure, and a notification arriving while mark-all is running.

## Scope and safety

This is a source-level audit and recommendation, not a fix. No application code, Firestore rules, notification documents, credentials, billing, IAM, or deployment were changed. No automated tests or production behavior tests were run.