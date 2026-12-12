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

## Approved owner self-service release (implementation pending)

This is the approved scope for the next release, to build after handover. It is a plan only; the current app has not yet received these changes.

- Keep public sign-up off. Adding a person to a workspace remains an administrator action: invite or create the Auth user, then add the workspace membership with the reviewed membership SQL procedure. Do not grant or infer permissions from `user_metadata`; authorization must continue to use the workspace membership role and database policies.
- Add a **Set your password** page for invite and recovery links. Keep a **Continue** action before verifying/consuming the link so email security scanners do not use the one-time token before the person opens it. On Continue, verify the link, show a clear expired/reused-link message on failure, set the password, and sign the person in. Do not log or retain the token or password beyond the auth request. Require 10 characters in the app and configure Supabase Auth to the same 10-character minimum; keep any stronger Supabase password-strength checks aligned with the app’s hint.
- Add **Forgot password?** to login. Use a neutral success message that does not disclose whether an email has an account. Send recovery links to the set-password route. Add Settings controls for current/new/confirmed password and **Your name** in user metadata; that name is for greeting and avatar initials only, never permissions.

### Supabase Auth and SMTP setup

1. In Supabase **Authentication → URL Configuration**, set the production **Site URL** to the app’s HTTPS origin. Add only the exact production and required preview redirect URLs, including the password setup route (for example `https://APP_HOST/set-password`). Avoid broad wildcard redirects in production. See [Supabase redirect URL configuration](https://supabase.com/docs/guides/auth/redirect-urls).
2. In **Authentication → Providers → Email**, leave public sign-ups disabled and set the minimum password length to **10** (and the chosen strength rule to match the application). Set email rate limits deliberately; the built-in mailer is for testing, not normal delivery.
3. Configure a verified sender domain and sender address with a transactional mail provider. Example: Brevo’s free plan currently advertises 300 sends per day; plan limits can change, so check its [current plan limits](https://help.brevo.com/hc/en-us/articles/8292912279954-Add-or-remove-emails-to-your-plan) before relying on it. Publish the domain’s SPF and DKIM records and verify the sender in Brevo. Create an SMTP credential in Brevo; in Supabase **Authentication → SMTP Settings**, enable custom SMTP and enter the provider’s SMTP host, port (use TLS/STARTTLS as recommended by the provider), SMTP login, SMTP key, sender email, and sender name. Do not use an API key in the SMTP password field. Keep provider credentials private and rotate them if exposed. See [Supabase custom SMTP setup](https://supabase.com/docs/guides/auth/auth-smtp).
4. Update the Supabase invite and password-recovery email templates to send the recipient through the configured Site URL/allowed redirect and the app’s set-password page. Use Supabase’s supported confirmation URL/token variables; do not put a password in a URL. See [Supabase Auth email templates](https://supabase.com/docs/guides/auth/auth-email-templates).
5. Test invitation, recovery, expired/reused links, password minimum/strength, neutral forgot-password response, and first sign-in using a non-production account before release.
