# Story expiry live UI audit

## Finding: expired Stories are removed only when a Firestore snapshot changes

### Evidence

In `src/StoriesTray.jsx`, `publishVisibleStories()` filters Story documents using `expiresAt > Date.now()`. However, that function is called from the Story query snapshot callbacks. There is no scheduled expiry boundary or periodic refresh in the Story tray to cause the filter to run when a Story reaches its expiry time.

The `visibleStories` list is then derived from the stored `stories` state and block list. If no further snapshot event occurs, a Story that was valid at the last snapshot can remain in the tray after its expiry time. The selected Story viewer also derives from this same state.

The notification deep-link handler separately checks expiry when it opens a requested Story, and Firestore rules reject reads/reactions according to current visibility and expiry. Those checks do not automatically remove an already-rendered Story card when the local clock crosses the expiry boundary.

### Impact

A Story can remain visually listed after its 24-hour lifetime has elapsed, until another snapshot update or component lifecycle event refreshes the list. This is a stale-UI issue; it does not establish that expired Story content remains readable from Firestore.

### Recommended correction

- Schedule the next local expiry refresh for the earliest currently loaded Story expiry, rather than relying on unrelated Firestore changes.
- On the expiry boundary, remove expired Stories and close or advance the viewer if its selected Story has expired.
- Recalculate the next expiry whenever the loaded Story set changes; clean up scheduled work on unmount.
- Keep Firestore rules as the authoritative access control. A client-side timer is only UI freshness, not security enforcement.
- Add tests using a controllable clock for card removal at expiry, viewer closure/advance, multiple Stories with different expiry times, newly received snapshots, and timer cleanup.

### Scope and safety

This is a source-level finding, not a timed browser reproduction. This review is documentation-only. No application code, Firestore rules, production data, credentials, billing, IAM, or deployment were changed. The proposed correction and tests have not been implemented or executed.
