# Workspace handover runbook

Use this sequence in the Supabase Dashboard and the app. The SQL steps below are for the Supabase SQL Editor, which runs with database-owner permissions. They do not need `psql` or `PGSERVICE`. Do not run these steps against production unless production is the intended workspace and you have explicitly approved that operation.

## 1. Back up

Pause app use and device sync for the workspace. In the Supabase Dashboard, export the workspace rows from these seven tables, filtered by the target `workspace_id`: `dispatch_delivery_events`, `dispatch_run_lines`, `dispatch_runs`, `movements`, `riders`, `items`, and `clients`. Keep the exports in a private location and confirm they open before continuing. Do not include or remove `auth.users`, `members`, or the workspace as part of this cleanup.

## 2. Dry run

Open [`scripts/cleanup-test-business.sql`](../scripts/cleanup-test-business.sql). Replace the single `REPLACE-WITH-WORKSPACE-UUID` value in its setup block. In SQL Editor, select and run only the setup and **SECTION 1 — DRY RUN** portion, stopping before the opening `/*` for Section 2. It only reads data and returns a count for each cleanup table. Confirm the workspace ID and that the counts are the rows you intend to remove.

## 3. Cleanup

In the same file, replace `__WORKSPACE_NAME_NOT_ENTERED__` with the exact workspace name as shown in the dashboard. Remove only the outer `/*` before Section 2 and its matching `*/` after `COMMIT;` to uncomment the guarded apply section. Then select and run the full file. The SQL checks that the typed name exactly matches the workspace ID before deleting anything. It prints counts before and after and runs the deletion in one transaction. Any error aborts the transaction.

The cleanup removes delivery events, dispatch lines, movements, dispatch runs, riders, items, and clients. This schema has movements referencing dispatch runs, so movements must be deleted before runs to satisfy the foreign key (the delivered script does that). It also removes self-referencing correction rows from their leaves inward. Only the movement delete guard is disabled, only within the transaction, and it is re-enabled before commit. Re-running after a successful cleanup is safe: counts are zero and the deletes affect no rows. The workspace, memberships, and Auth users are left alone. The SQL Editor's database-owner role can delete rows even though API `UPDATE`/`DELETE` grants are revoked; the cleanup does not use `UPDATE`.

## 4. Verify

Open [`scripts/verify-test-business-cleanup.sql`](../scripts/verify-test-business-cleanup.sql), replace its workspace UUID, and run the whole query. Confirm that the workspace is `FOUND`, each listed trigger reports `ENABLED`, and every table row count is `0`. Keep app/device writes paused until this check passes.

## 5. Create the owner account

If the owner does not yet have an Auth account, invite or create the user in Supabase Authentication first. This is an Auth-user creation step, separate from workspace membership. Do not create another Auth account if the intended email already exists.

## 6. Add owner membership

Open [`scripts/add-workspace-owner.sql`](../scripts/add-workspace-owner.sql) in SQL Editor. Replace the workspace UUID and owner's email and run it. The script refuses if the workspace or Auth user cannot be found, or if that user is already a member. It inserts only the `owner` membership row.

## 7. Check first sign-in

Have the owner sign in through the app. Confirm the workspace opens and Stock is empty and ready for setup. Only then resume app use and device sync.

If the owner later needs to leave the workspace, first ensure another owner remains. Then run the membership-removal statement in [`docs/OWNER_QUICK_START.md`](OWNER_QUICK_START.md); it removes that membership only and leaves the Auth account and workspace intact.
