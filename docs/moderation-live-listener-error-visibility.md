# Moderator appeal and audit-history listener failures are only logged to the console

## Scope and evidence

Source-level review of `src/ModeratorPanel.jsx` on production `main`:

- The reports `onSnapshot` error callback logs the error and sets the visible page error to "Unable to load moderation reports." It also clears the loading state.
- The appeals `onSnapshot` error callback only calls `console.error('Appeals:', err)`.
- The moderation-actions history `onSnapshot` error callback only calls `console.error('Moderation history:', err)`.
- The appeals and action-history sections render from their local arrays. The visible error state is not set by either listener failure callback.
- The global loading state is set false by the reports listener, not by appeals/history listener readiness.

## Finding

If Firestore denies or cannot deliver the appeals or moderation-history subscription (for example, a permission regression, index/configuration problem, or transient connectivity issue), the moderator panel silently keeps an empty or stale list. The moderator receives no in-product indication that the appeals or audit history failed to load and may mistake missing records for there being no appeals/actions.

This is a source-level failure-path finding; no live outage or browser reproduction was performed.

## Recommended fix

Track independent load/error states for reports, appeals, and moderation history. In each listener error callback, set a section-specific error message and preserve any already-loaded records while clearly marking them stale/unavailable. Provide a retry/re-subscribe action where appropriate. Avoid presenting an empty-state message when the underlying listener has failed.

Do not expose internal Firestore error details or sensitive record contents in user-facing messages; retain diagnostic logging for developers.

## Regression tests

- Simulated appeal listener permission failure displays an appeals-specific unavailable state.
- Simulated moderation-history listener failure displays an audit-history-specific unavailable state.
- Previously loaded records remain visible but are marked stale/unavailable after a listener failure.
- A successful resubscription clears the section error and refreshes records.
- A genuine empty result still displays the normal empty state.
- Reports listener behavior remains unchanged.

## Safety boundary

Documentation only. No application code, Firestore rules/data, credentials, IAM, billing, or production deployment changed.
