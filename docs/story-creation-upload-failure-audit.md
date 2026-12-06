# Story creation upload-failure audit

## Finding

`src/StoriesTray.jsx` uploads the selected image or video to Cloudinary with `uploadToCloudinary(file)` and then creates the Firestore story document with `addDoc(collection(db, 'stories'), ...)`.

If the Cloudinary upload succeeds but the Firestore `addDoc` fails (for example, because the member's session expires, Firestore rejects the write, or connectivity is lost), the catch handler reports that the Story could not be published. It does not delete or otherwise record the uploaded Cloudinary asset. The result can be an orphaned media asset that is not attached to any Story.

This is a narrower, separately verified instance of the general media-upload persistence risk: the Story creation path specifically has no compensation/cleanup after the upload succeeds and the Firestore write fails.

## Recommended direction

- Keep the uploaded Cloudinary `public_id` from the upload response as well as its secure URL.
- On Firestore creation failure, use a trusted server-side cleanup operation to delete only the exact newly uploaded asset, with authorization bound to the uploading member and a retryable cleanup record.
- Do not put Cloudinary API secrets in browser code or attempt privileged deletion from the client.
- Make cleanup idempotent and auditable; never delete assets referenced by an existing Story or profile.
- Consider a pending-upload record or server-mediated create flow so interrupted publication can be reconciled safely.

## Regression coverage

- Successful upload and Story document creation retains the asset.
- Firestore rejection after successful upload records and retries cleanup for only the new asset.
- Cleanup failure is visible/retryable and does not falsely report successful cleanup.
- A retry does not delete a media asset already referenced by a valid Story.
- No Cloudinary secret is exposed to the browser bundle.

## Scope and safety

This is a source-level audit and recommendation, not a fix or asset inventory. No Cloudinary assets were deleted or modified. No application code, Firestore rules, data, credentials, billing, IAM, or deployment were changed. No automated tests were run.