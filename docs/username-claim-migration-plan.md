# Username claim migration plan

Status: design only; no account records or application code changed  
Reviewed against: `main`, 2026-12-06

## Current behavior

- New email/password registrations create `usernameClaims/{username}`, `users/{uid}`, and `publicProfiles/{uid}` in one Firestore transaction (`src/App.jsx`, registration handler).
- Profile edits create the new claim, read/release the previous claim when owned by the member, and update `users`, `publicProfiles`, and `profileDetails` in one transaction.
- Profile edits still run a `publicProfiles` username query before the claim transaction.
- The profile bootstrap path updates `publicProfiles/{uid}` for existing accounts but does not create a `usernameClaims` record.
- The existing `scripts/migrate-profile-details.py` migrates country/bio fields only; it does not backfill username claims.
- Firestore rules allow an authenticated user to directly get a claim document and deny listing the collection. Claim creation is owner- and active-account-constrained.

## Confirmed migration risk

The existing `usernameClaims` collection is authoritative for accounts that have claims, but current source does not establish that every legacy profile has one. Removing the `publicProfiles` query before a verified backfill could permit an existing username to be claimed by a second account.

A naive one-time backfill also needs collision handling: legacy `publicProfiles` may contain duplicate normalized usernames, malformed values, or usernames that normalize to the same key. A script must not silently pick a winner or overwrite an existing claim.

## Recommended safe sequence

### Phase 1 — Read-only inventory

Create a dry-run migration tool using a trusted server credential supplied only through the CI/runtime secret store. It must:
1. Page through all `publicProfiles` documents.
2. Read `uid` and `username`, apply the exact canonicalization used by registration/profile editing.
3. Report missing/invalid usernames, duplicate normalized names, claims already owned by a different UID, and profiles with missing UID.
4. Never write, repair, delete, or choose winners in dry-run mode.
5. Emit aggregate counts and a restricted collision report that contains only the minimum identifiers needed for manual reconciliation; never log emails, profile text, or credentials.

### Phase 2 — Resolve and backfill

After reviewing the dry-run report:
1. Resolve every collision explicitly; do not automatically transfer an existing claim.
2. Backfill only missing claims with a conditional create/precondition so an existing owner's claim cannot be overwritten.
3. Re-read the source profile and claim before each write; abort on changed or ambiguous data.
4. Make the operation resumable and idempotent; persist a migration cursor/checkpoint safely.
5. Run a second full inventory and require zero missing claims, zero duplicate normalized usernames, and zero owner mismatches before proceeding.
6. Keep the old publicProfiles username query temporarily as a compatibility guard during rollout, but do not treat it as the final security boundary.

### Phase 3 — Switch client availability checks

Change registration and profile editing to use exact direct gets of `usernameClaims/{normalizedUsername}` only. The transaction remains the final uniqueness authority: it must read the claim and reject it when owned by another UID. Do not trust a preflight read alone because another account can claim the name between the read and write.

Remove the `publicProfiles` username query only after the backfill verification gate has passed and both registration and profile editing have migrated.

### Phase 4 — Restrict directory reads

Only after every remaining legitimate caller has migrated (Friends, Messages, registration, profile editing, and any other directory consumers), tighten `publicProfiles` list rules in the same coordinated release as client changes. Retain owner writes and the current direct-get block check.

## Required tests

- New registration creates a claim atomically with user and public profile records.
- Existing profile without a claim is represented in dry-run output and is not silently overwritten.
- Duplicate normalized legacy usernames stop the migration and require explicit resolution.
- Existing claim owned by another UID is never overwritten.
- Backfill is idempotent and safe to resume after interruption.
- Registration and profile edit use exact claim gets, not publicProfiles list queries.
- Two concurrent attempts to claim the same username result in exactly one owner.
- Renaming releases only the previous claim owned by that same UID.
- Profile bootstrap does not create or transfer claims without the controlled migration.
- All directory consumers have migrated before list access is denied.

## Operational and approval boundary

This is a design document only. No production credential, IAM permission, migration script, Firestore record, application code, security rule, billing setting, or deployment was changed. A production inventory/backfill requires an explicitly approved trusted runtime, least-privilege access, backup/rollback plan, collision review, and owner approval before execution.
