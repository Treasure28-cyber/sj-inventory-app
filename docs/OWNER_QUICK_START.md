# SJ Inventory owner quick start

## Sign in and check today

Open the app address provided by the project administrator and sign in with your owner email and password. The app has no self-service sign-up or password-reset page; ask the administrator for access help.

Home shows stock on hand, low-stock alerts, today’s receipts and dispatches, delivered quantity, and quantity still with riders. **Close day** is the button on Home. On a phone, the bottom navigation has Home, Stock, Dispatch, History, and Reports.

## Set up stock and record work

1. Open **Receive goods** from Home or Stock to create catalogue entries. Select **Add client**, enter the business name and optional contact, and choose **Next: add the first product**. Enter the first product details, then select **Save client and product**. Both records save together or neither does. New products start at zero stock.
2. Enter the quantity received and date, then choose **Save receipt** to record opening stock. After creating a product from Stock, use **Receive goods for it** to open this page with the client and product selected.
3. Open **Dispatch** to send goods to a rider or record goods returned by a rider. Choose products with stock available, enter whole quantities and the destination. If a product is missing or has zero stock, use Receive goods first. Save once; the app queues the movement on the device if the connection is unavailable.
4. Open **Close day** from Home. Select a rider, enter the quantity returned for each open dispatch (or choose **Mark all delivered**), then save. Delivered quantity is calculated. Corrections require a reason.
5. Use **Stock** to confirm current balances. Add products from the **+ Add product** control beside a client heading. Use **History** to find an entry. Movements are retained; correct a mistake with a reason instead of editing or deleting it.
6. Use **Reports** to choose a date and review or export the daily totals. Delivered is informational and does not change stock.

## Connection and sign-in reminders

An entry saved offline stays on that browser on that device until it uploads. Keep the app’s site data and use **Try again** if an upload is still pending or a refresh notice appears. Do not clear browser data or switch devices until pending entries have uploaded.

When a session expires, the app returns to the sign-in page. Sign in again to continue. If a page says it is showing the last loaded data, that copy may be out of date; check the connection and use **Try again** before acting on it.

## Get help

Ask the project administrator for account access, password changes, invitations, deployment, or data corrections that cannot be made with the in-app correction flow. The app does not track payments, debts, or automatic unit conversions.

## Workspace owner setup and removal

Run this SQL in the Supabase SQL Editor using an administrative connection. Replace both values first. It adds an existing Auth user as an owner, and raises an error if the workspace or email is missing or if that user is already a member. It does not create or change an Auth user or workspace.

```sql
DO $$
DECLARE
  target_workspace_id uuid := 'REPLACE-WITH-WORKSPACE-UUID';
  target_owner_email text := 'REPLACE-WITH-OWNER-EMAIL';
  target_user_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.workspaces AS w WHERE w.id = target_workspace_id
  ) THEN
    RAISE EXCEPTION 'Workspace % was not found', target_workspace_id;
  END IF;

  SELECT u.id INTO target_user_id
  FROM auth.users AS u
  WHERE lower(trim(u.email)) = lower(trim(target_owner_email));
  IF target_user_id IS NULL THEN
    RAISE EXCEPTION 'Auth user with email % was not found', target_owner_email;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.members AS m
    WHERE m.workspace_id = target_workspace_id AND m.user_id = target_user_id
  ) THEN
    RAISE EXCEPTION 'This user is already a member of workspace %', target_workspace_id;
  END IF;

  INSERT INTO public.members (workspace_id, user_id, role)
  VALUES (target_workspace_id, target_user_id, 'owner');
END;
$$;
```

To remove your own membership later, replace the workspace UUID and email with the same values. Ensure another owner remains first. This deletes only that membership row; it leaves the Auth user and workspace intact.

```sql
DELETE FROM public.members AS m
USING auth.users AS u
WHERE m.user_id = u.id
  AND m.workspace_id = 'REPLACE-WITH-WORKSPACE-UUID'::uuid
  AND lower(trim(u.email)) = lower(trim('REPLACE-WITH-OWNER-EMAIL'));
```

## Test-business handover and cleanup order

Do these steps in order. Pause app use and device syncs before making the backup, and keep them paused through cleanup and verification. Use the Supabase Dashboard SQL Editor for the SQL steps; no `psql`, `PGSERVICE`, or production migration is involved.

1. **Back up the business data.** In Table Editor, export a CSV for each of these tables, filtered to the target `workspace_id`: `dispatch_delivery_events`, `dispatch_run_lines`, `dispatch_runs`, `movements`, `riders`, `items`, and `clients`. Keep the files in a private folder. Do not export or delete `auth.users`, `members`, or the workspace as part of this cleanup.
2. **Dry run.** Open [scripts/cleanup-test-business.sql](../scripts/cleanup-test-business.sql), replace `REPLACE-WITH-WORKSPACE-UUID` once, and run the file as written. The Apply section is commented out by default. The result is just a count for each of the seven tables. Confirm the workspace ID and counts before continuing.
3. **Clean up.** In that same SQL file, replace `__WORKSPACE_NAME_NOT_ENTERED__` with the exact workspace name copied from the dashboard. Edit only the value in the `expected_workspace_name` declaration. Remove the `/*` and `*/` around the Apply section, then run the full file. It prints counts before and after, checks the exact workspace name, and deletes in this schema-safe order: delivery events, dispatch lines, movements, dispatch runs, riders, items, clients. Movements reference dispatch runs, so runs must be deleted after their movements. The deletes are inside one transaction. The movement delete guard is disabled only in that transaction and re-enabled before commit; any error rolls the transaction back. The workspace, memberships, and Auth users are untouched. Running the cleanup again is safe once those table counts are zero.
4. **Verify.** Open [scripts/verify-test-business-cleanup.sql](../scripts/verify-test-business-cleanup.sql), replace its workspace UUID, and run it. Confirm each listed trigger says `ENABLED` and each table count is `0`.
5. **Create the owner account.** If the intended owner does not yet exist in Supabase Auth, invite or create that Auth user in the dashboard first. If the Auth user already exists, continue to the next step.
6. **Add workspace membership.** Run the owner-membership SQL in **Workspace owner setup and removal** above, replacing the workspace UUID and owner email. It refuses to proceed if either is missing or the user is already a member.
7. **Check first sign-in.** Have the owner sign in through the app, confirm the workspace opens, and confirm Stock is empty and ready for setup. Resume device syncs only after this check.

The cleanup SQL uses the database-owner access already provided by Supabase SQL Editor. It can delete rows even when API roles have `DELETE` revoked; it does not issue `UPDATE` statements. It temporarily disables only the movement delete trigger, then restores it before commit. The verification query checks that the movement mutation guards and delivery-event validation trigger are enabled again.
