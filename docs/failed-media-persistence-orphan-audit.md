# Failed media persistence orphan audit

## Finding: successful Cloudinary uploads are not compensated when Firestore persistence fails

### Evidence

The shared `uploadToCloudinary()` helper returns both the Cloudinary `publicId` and secure URL.

In `src/App.jsx`, the post publishing flow uploads selected media first, adds the returned URL/public ID to a new post object, and only then calls `addDoc(collection(db, 'posts'), newPost)`. If that Firestore write fails, the catch handler displays an error but does not remove the newly uploaded Cloudinary asset.

The profile save flow similarly uploads a new profile image and/or cover image before username availability checks and the Firestore transaction. If a later check or transaction fails, the newly uploaded assets are not rolled back or queued for cleanup. The existing profile remains unchanged, but the new Cloudinary objects can be left unused.

The story publishing path has the same upload-then-addDoc sequence; story deletion's separate cleanup gap is documented in PR #179.

### Impact

Network failures, permission errors, username conflicts, or other Firestore persistence failures after a successful upload can leave unreferenced Cloudinary assets. Repeated retries can accumulate unused storage. For profile edits, uploading both image types and then failing partway through the save can leave one or both new assets orphaned.

This is an asset lifecycle and storage-efficiency concern. It does not mean users can access another member's private data, and this review did not inspect the Cloudinary account for actual orphaned objects.

### Recommended correction

- Track each newly uploaded `publicId` and resource type within the operation.
- If Firestore persistence fails, enqueue a trusted cleanup request or invoke a trusted server-side deletion operation; never expose Cloudinary API secrets in the browser.
- Prefer a durable cleanup queue/outbox so browser closure or network loss cannot silently abandon cleanup.
- Ensure cleanup is idempotent and only deletes assets created by the failed operation; never delete the previous profile image/cover still referenced by the active profile.
- For profile saves with two uploads, test failures after the first upload, after the second upload, during username validation, and during transaction commit.
- Add post/story tests for Firestore write failure after upload, successful persistence retaining assets, retry behavior, and cleanup authorization.
- Add a periodic reconciliation process for old unreferenced Cloudinary assets only after a safe inventory and retention policy are defined.

### Scope and safety

This is a source-level failure-path review, not a Cloudinary inventory or fault-injection test. This review is documentation-only. No application code, Firestore rules, production data, Cloudinary assets, credentials, billing, IAM, or deployment were changed. No assets were deleted and no tests were run.
