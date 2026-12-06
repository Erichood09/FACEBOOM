# Story notification navigation effect audit

## Finding: opening a notification Story can repeatedly fetch and update the Story list

### Evidence

In `src/StoriesTray.jsx`, the effect that handles `openStoryId`:

1. Fetches the requested Story with `getDoc`.
2. Builds a new array from the current `stories` state.
3. Calls `setStories(next)`.
4. Has `stories` in its dependency array.

The effect therefore invalidates itself when its own state update changes the array reference. Even when the requested Story is already present, the code constructs a new array and calls `setStories` again. While `openStoryId` remains set, this can create a repeated fetch/render cycle rather than a one-time deep-link operation.

### Impact

Opening a Story from a notification may repeatedly read the same Story and rerun the navigation effect. This can cause unnecessary Firestore reads, repeated state updates, and unstable Story navigation while the notification target remains active.

### Recommended correction

- Make the deep-link effect depend on the requested Story ID and stable identity inputs, not the mutable `stories` array it updates.
- Use a ref or a dedicated one-shot navigation state to prevent processing the same request repeatedly.
- When applying the fetched Story, use a functional state update and avoid replacing the array when no meaningful change is needed.
- Keep the existing visibility, block, and expiry checks.
- Ensure cleanup prevents stale asynchronous results from changing state after the request changes or the component unmounts.
- Add regression coverage verifying one requested Story is fetched/processed once per navigation request, repeated renders do not refetch it, changing the requested ID loads the new Story, and denied/expired/blocked Stories remain unavailable.

### Scope and safety

This is a source-level finding, not a browser or emulator reproduction. This review is documentation-only. No application code, Firestore rules, production data, credentials, billing, IAM, or deployment were changed. The proposed correction and tests have not been implemented or executed.
