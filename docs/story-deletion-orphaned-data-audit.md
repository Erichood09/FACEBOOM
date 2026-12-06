# Story deletion orphaned data audit

## Finding: deleting a Story removes only the parent document

### Evidence

In `src/StoriesTray.jsx`, `deleteOwnStory(story)` verifies that the selected Story belongs to the signed-in member and then calls:

```js
await deleteDoc(doc(db, 'stories', story.id));
```

The Story model has a nested `stories/{storyId}/reactions/{reactionUid}` subcollection. The application writes reaction documents there, and the Firestore rules define separate permissions for that subcollection. The Story deletion handler does not enumerate or delete those reaction documents.

The Story upload path also stores the Cloudinary media URL returned by `uploadToCloudinary`, but the deletion handler does not invoke any Cloudinary asset-deletion operation.

### Impact

Deleting a Story removes its parent Firestore document but does not by itself cascade-delete nested reaction documents. Those reaction records can remain orphaned in Firestore. The uploaded media asset may also remain in Cloudinary after the Story is deleted, consuming storage and leaving an unmanaged asset.

This audit does not establish that orphaned reactions or media are publicly readable after the parent Story is removed. The concern is incomplete data and asset lifecycle cleanup.

### Recommended correction

- Add a trusted, bounded cleanup workflow for the Story's reaction subcollection; do not rely on client-side enumeration if security rules or scale prevent safe complete cleanup.
- Delete the Cloudinary asset only through a trusted server-side operation that validates Story ownership and uses a server-held Cloudinary credential. Never expose an API secret in the browser.
- Make cleanup retryable and idempotent. Record a deletion/cleanup state so partial failures can be retried without restoring the Story.
- Define behavior for expired Stories and failed cleanup, including a periodic orphan/asset reconciliation process if appropriate.
- Add tests for Stories with zero, one, and many reactions; partial cleanup failures; retry; unauthorized deletion; and media deletion failure.

### Scope and safety

This is a source-level lifecycle finding. This review is documentation-only. No application code, Firestore rules, production data, Cloudinary assets, credentials, billing, IAM, or deployment were changed. No cleanup was executed and no tests were run.
