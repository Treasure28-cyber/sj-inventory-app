# SJ Inventory: User Guide and Workflow

Owner handover quick start: [docs/OWNER_QUICK_START.md](docs/OWNER_QUICK_START.md).

## Owner handover security note — 8 December 2026

A read-only production audit found an unscoped owner check in the `public.members` insert and update policies: the inner `m.workspace_id` is compared to itself because the outer column is unqualified. This can let an owner in one workspace add or alter membership rows in another workspace. Do not apply a corrective migration from this note; the owner must review and explicitly approve any production change. The audit also found unnecessary `TRUNCATE`, `TRIGGER`, `REFERENCES`, and `MAINTAIN` ACLs for `anon` and/or `authenticated` on public objects. RLS is enabled for all nine public tables, but it does not protect `TRUNCATE`.

The production export bucket is private. The prepared test-business cleanup procedure is [scripts/cleanup-test-business.ps1](scripts/cleanup-test-business.ps1); it has not been run. It requires a workspace UUID, pauses device writes, makes a consistent client-side CSV backup, checks for the owner membership, and performs deletions in a transaction only when explicitly invoked with `-Apply`.

This guide explains how to sign in, set up a client’s products, record stock changes, and understand what each page is for. The receiving, dispatch, rider, whole-number quantity, and unit-label migrations are live in production.

### Prepared security migration — do not apply until approved

The prepared corrective migration is `supabase/migrations/20261208000100_harden_workspace_members_and_public_grants.sql`. Run it after all migrations through `20261207000300_close_day_settlements.sql` have been applied. Its rollback-safe SQL regression test is `supabase/tests/member_workspace_isolation.test.sql`; run it after the migration and before any deployment. Existing SQL tests are `create_client_with_first_product.test.sql`, `movement_entry_times.test.sql`, and `dispatch_settlement.test.sql`; run all four, in that order, against the local Supabase database. Do not apply the migration to production until the owner confirms approval.

## What SJ Inventory is for

SJ Inventory helps a logistics workspace keep a record of goods held for each client business. The team records stock received and stock sent out. The application calculates what remains from those records, highlights products that have reached their low-stock alert, and provides a history and daily report.

The basic flow is:

```mermaid
flowchart LR
    A[Sign in] --> B[Add or choose a client]
    B --> C[Add or choose a product]
    C --> D[Receive goods or Dispatch Out / Return]
    D --> E[Stock balance updates]
    E --> F[Home: today's activity and low stock]
    E --> G[History: individual movements and corrections]
    E --> H[Reports: daily opening, in, out, and closing]
```

## Important terms

| Term                | Meaning in the app                                                                                                                |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **Workspace**       | The SJ Inventory account area that holds its client businesses, products, and movements.                                          |
| **Client**          | A business whose goods the workspace tracks.                                                                                      |
| **Product / item**  | A type of goods tracked for one client, such as “Rice 50 kg Bag.” The same product name for two clients is tracked separately.    |
| **Unit**            | A short text label for a product’s quantity, such as bags, cartons, or pieces. Do not put a quantity or digits in the unit field. |
| **Movement**        | A dated record that stock came in, went out, or was corrected.                                                                    |
| **On hand**         | The current calculated quantity remaining for one product and client.                                                             |
| **Low-stock alert** | The quantity at or below which the item is shown as low stock.                                                                    |
| **Reference**       | Optional paperwork or transaction identifier, such as a waybill number.                                                           |
| **Destination**     | Optional location or recipient for an Out movement.                                                                                |
| **Pending sync**    | A movement saved in this browser on this device that has not yet been confirmed in Supabase.                                      |

## Before the user signs in

There is no public sign-up form in the app. A workspace owner or project administrator creates the user’s login and adds the account to the workspace. After that, the user signs in with the email address and password they were given.

The first owner account is created during the one-time project setup. Additional staff accounts are provisioned by the workspace owner through the project’s Supabase administration workflow; there is not currently a member-management screen inside SJ Inventory.

The application login is separate from a Vercel account. Users should open the public SJ Inventory deployment URL and sign in with their SJ Inventory email and password. If a user is asked to log in to Vercel, they have reached a Vercel-protected deployment or preview link rather than the normal public app sign-in page. The owner should share the production app URL and check deployment protection settings.

## Signing in

1. Open the SJ Inventory app link.
2. Enter the email address associated with the workspace account.
3. Enter the account password. Use the eye button to show or hide it while typing.
4. Select **Sign in**.

If sign-in fails, check the spelling of the email and password, confirm the account was created, and ask the workspace owner to check access. The app currently has no self-service sign-up or password-reset flow.

The first sign-in and first data load need an internet connection. Once signed in, the app can save movements offline as described below.

## Getting around

### On a computer

The left sidebar links to **Home**, **Dispatch**, **Stock**, **History**, and **Reports**. **Account settings** is at the bottom of the sidebar.

### On a phone

The bottom navigation provides **Home**, **Stock**, a prominent central **Dispatch** button, **History**, and **Reports**. Tap the account avatar at the top to open Settings. **Receive goods** is opened from Home or Stock and does not add another navigation item.

The central **Dispatch** button opens the Out to rider and Return workflows. **Receive goods** is its own page, opened from Home or Stock.

## First-time inventory setup

**Receive goods** is its own page for adding a client and product catalogue and recording received stock. **Dispatch** records goods going Out to a rider or being Returned by a rider.

1. Open **Receive goods** from Home or Stock. Catalog creation happens here.
2. Under **Client**, choose an existing client or open **Add client**.
3. For a new client, enter the business name and optional contact, then select **Save client**. The client is selected and the **Add product** panel opens automatically.
4. Enter the product name, unit, and low-stock alert in **Add product**; product code is optional under **More options**. Select **Save product**.
5. The new product is selected automatically. Enter the quantity received and date, then select **Save receipt**. New products begin at **0 on hand** until a receipt is saved.

Adding a product defines _what_ will be tracked. It does not set a starting stock quantity. Record opening stock through **Receive goods** so the app has a dated record of how it entered the system.

The low-stock alert is a whole number. New products start with an alert of 5 unless changed during setup. A workspace member can change an item’s name, unit label, and alert later from the Stock page. Saving these details does not change stock quantities or movement records. The live database rule checks newly inserted or edited item rows, and the constraint has been validated against existing rows after the Treasure Tea unit was corrected to `pieces`.

Adding or editing the client and product catalogue requires an internet connection.

## Page-by-page guide

### Home: what needs attention today

Home is the daily overview. Its **Today** row shows four separate quantities:

- **Received today**: goods received today.
- **Went out today**: goods dispatched today.
- **Came back today**: goods returned by riders today.
- **Delivered today**: quantity confirmed delivered today; it does not affect stock.
- **Still with riders**: dispatched quantity minus returned, delivered, and cancelled quantities. Settled lines are excluded.
- **On hand**: totals grouped by unit, across all clients. Quantities with different units are not added together.
- **Low stock**: products whose on-hand quantity is at or below their low-stock alert.
- **Recent movements**: the five newest entries, with the movement, quantity, rider when applicable, and entry time. Select **View history** for the full log.

Select **View stock** to investigate a low-stock item or **View history** to review more activity. If there are no products, choose **Receive goods** to add a client and its first product.

Select **Close day** to settle dispatch lines by rider. Each rider is marked **Open** while any line remains unsettled and **Settled** when all lines are fully returned, delivered, or cancelled. Open a rider to review the product, quantity sent out, destination, and dispatch time. Enter only the returned quantity; delivered is calculated as the remaining quantity. **Mark all delivered** sets every open line's returned quantity to zero. A settlement records returns as ordinary Return movements and delivery as an append-only confirmation that does not change stock. Use **Correct settlement** to add a reasoned correction record. Later dispatches entered for that rider on the same day after a close are allowed and marked **Added after close**.

Use the Stock page to see each product and client separately.

### Dispatch: record rider dispatches and returns

Dispatch has two workflows: **Out to rider** and **Return**. Choose a rider from the list; riders are added, renamed, and deactivated only in **Settings**. If no riders exist, use the Settings link shown on Dispatch.

An Out can contain multiple product lines. Each line requires a client, that client’s product, a whole-number quantity greater than zero, and a non-negative amount typed for that dispatch line. The amount is not a product price. Destination and waybill/reference are optional. The app shows stock on hand, prevents combined lines from exceeding available stock, and disables products with zero stock. If a product is missing, use **Receive goods** first. Dispatch has no client or product creation controls. Dispatch entries are grouped into a run.

A Return is selected from the chosen rider’s outstanding Out entries. Its quantity cannot exceed what remains with that rider. A Return is a separate movement that adds stock back; it is not a new receipt. After saving an Out, **Save and start another rider** clears product lines and resets the rider selection. **Clear form** clears product lines while keeping the selected rider.

### Receive goods: record client stock received

Open the separate **Receive goods** page from Home or Stock. Choose a client and one of that client’s products, enter the quantity received, date, and optional waybill/reference, then select **Save receipt**. This records goods received into stock.

Then:

1. Choose the client business.
2. Search for and select that client’s product. If it does not exist, use **Add product** below the product search. For a new client, save its business name and optional contact with **Add client**; the app selects it and opens **Add product** automatically.
3. Enter the quantity. Quantities are whole numbers greater than zero; use the minus and plus buttons to decrease or increase by one.
4. Choose the date the movement occurred. It defaults to today and can be changed for earlier or late entries.
5. Optionally enter a reference, such as a waybill number.
6. Select **Save receipt**.

The confirmation message states the quantity received and resulting on-hand quantity. If the result reaches the low-stock alert, the confirmation also says so. Use Dispatch for Out and Return entries.

The selected product remains available for the next entry, which is useful when logging several receipts for the same client.

### Stock: see what remains

Stock is the current inventory list. It groups the essential information for each product: product name, client, on-hand quantity with its unit, and status.

- **In stock** means the current quantity is above the low-stock alert.
- **Low** means the current quantity is at or below the alert.

Search by product name, SKU, or client. Filter the list by client. On a phone, products are shown as compact cards; on a larger screen, the list uses a table.

Use **+ Add product** beside a client heading to open the inline product panel. Choose a suggested unit or type one, set the low-stock alert, and optionally enter a product code under **More options**. Saving creates the product at zero stock; **Receive goods for it** opens Receive goods with that client and product selected. Clients are created only from Receive goods; save a new client first, then add its first product.

Use **Edit item** beside an item to change its name, unit label, and low-stock alert. Unit labels must be 1–40 characters and contain no digits. The editor shows an inline error for an invalid label. Saving item details does not change quantities or movements. To change stock, record a movement instead.

If Stock is empty, go to **Receive goods**, save a client, then add its first product. Record the opening quantity there if goods are already on hand.

### History: inspect individual movements

History is the movement log, ordered newest first. Each entry identifies the product, client, movement type, quantity change, and time. Where provided, it also shows the reference and destination.

Use the filters to narrow the list by:

- All movements, **Received**, **Out**, or **Returned**.
- Client.
- Date range.
- Product or adjustments under **More filters**.

Select **Clear filters** to return to the full list. Use **Load older movements** to fetch more entries when available. The **CSV**, **Excel**, and **PDF** buttons export the filtered history.

#### Correcting a movement

Movements are kept as an audit trail and are never edited or deleted. If an entry is wrong, select **Correct** on that row, enter the signed adjustment quantity and a reason, then save. A positive adjustment adds stock; a negative adjustment removes stock. The new History row describes the original movement and reason in plain wording, and the original entry receives a **Corrected** tag.

### Reports: understand a day’s stock changes

Reports provides a daily closing summary. Choose a date and, if useful, a client. The report groups products by client and shows:

- **Opening**: stock at the start of that date, before the day’s movements.
- **In**: quantity received during that date.
- **Out**: quantity sent out during that date.
- **Returned**: quantity returned from riders during that date.
- **Delivered**: quantity confirmed delivered during that date. This is shown for information and does not change the stock calculation.
- **Closing**: stock remaining at the end of the date.

Closing remains Opening + In - Out + Returned + Adjusted. Delivered does not change stock. Adjustments are included in the calculated closing quantity; open History to see an adjustment entry and its reason.

Each client section includes totals. The report can be exported as **CSV**, **Excel**, or **PDF**. Reports are useful for reviewing a selected day; use Stock when you need the current on-hand quantity.

If no rows appear, check the selected date and client. The daily report only has rows for products with recorded activity on that date. Record a movement for that date if the activity is missing.

### Settings: see the account and sign out

Settings shows the signed-in account’s display name, email address, workspace, and role. The **Riders** section is the only place to add, rename, deactivate, or reactivate riders. A rider with movement or run history is deactivated so old records retain the rider; a rider with no history can be removed. The **Sign out** button ends the session on this device and returns to the login page. Other devices remain signed in.

Settings does not edit profile details, invite staff, change passwords, or show sync controls. Ask the workspace owner for account or access changes.

## How stock quantity is calculated

For each product and client:

```text
On hand = In - Out + Returns + signed adjustments
```

Example: 7 on hand, 2 sent out to a rider, then 1 returned gives 6 on hand. A separate example is 39 on hand plus 50 received, then 50 dispatched, leaving 39. If the item’s low-stock alert is 5, it is flagged **Low** when on hand is 5 or less.

The **unit** is the label attached to that product’s count. Keep the unit consistent for a product: do not record the same item partly in cartons and partly in individual pieces unless the conversion is handled outside the app.

## Saving, syncing, and offline use

The app saves a movement in the current browser on the device first, then syncs it to the workspace when the internet is available. Movement entry screens indicate whether a save is synced, waiting, or has a sync issue.

Once synced, workspace members can see the shared data when they sign in on another device. Movements that are still pending exist only in the browser where they were entered.

- **Online:** the movement is saved locally and sync begins automatically.
- **Offline:** the movement stays in that browser’s local queue and should sync after reconnecting.
- **Pending or failed:** keep the browser’s site data on that device until the movement syncs. Clearing browser storage or switching devices before syncing can remove a movement that has not reached the workspace yet.

If a movement screen shows a sync failure after you reconnect, check the connection and available stock, then select **Retry sync** when shown. The app also retries automatically.

Client and product setup require a connection. The first visit and sign-in also require a connection.

## Quick daily routine

1. Open Home and check the low-stock list.
2. Choose **Receive goods** to record goods received from clients.
3. Choose **Dispatch** and record each rider’s outgoing goods or returns.
4. Open Stock to confirm the current balances and statuses.
5. Use History to find a specific movement or correct a mistake with a reason.
6. Use Reports to review or export a day’s opening, in, out, returned, and closing quantities.

## What the app does not currently do

- Let a visitor create an account or reset their own password.
- Let an owner invite or manage users inside the app.
- Set the opening quantity as part of product creation; use **Receive goods** to record opening stock.
- Convert between units automatically.
- Accept digits in a unit label; enter counts in the quantity field instead.
- Change or delete a saved movement; use a reasoned adjustment instead.
- Offer a self-service profile editor or account security controls in Settings.

For access, workspace membership, deployment, or account changes, contact the workspace owner or project administrator.
