# Project decisions and plan

This file records product, workflow, and database decisions for SJ Inventory. Update it when a decision changes or a phase is completed.

## Stock rule

**On hand = In - Out + Returns + signed adjustments.**

## Decisions to date

- Owner handover quick-start instructions live in `docs/OWNER_QUICK_START.md`; keep them aligned with `USER_WORKFLOW.md`.
- Security audit on 2026-12-08 is read-only. It found production `public.members` insert/update RLS policy checks where `m.workspace_id = m.workspace_id`, an unscoped owner check. A corrective migration requires explicit owner review and must not be applied to production without approval.
- The live public tables have RLS enabled, but the audit found extra `TRUNCATE`, `TRIGGER`, `REFERENCES`, and `MAINTAIN` grants to API roles on some objects. Revoke unnecessary grants and fix default privileges in a reviewed migration before handover; no grant changes have been applied.
- The `movement-exports` storage bucket is private. `Content-Security-Policy` still needs a nonce-aware implementation and browser testing; do not add a weak policy that permits arbitrary inline scripts.
- `scripts/cleanup-test-business.ps1` and its SQL transaction are prepared as an explicit, unrun operator procedure. It requires a workspace UUID, paused device writes, a consistent CSV backup, owner/workspace checks, and a transaction. Do not run it without the owner’s approval.

- Receive goods is its own page.
- Client and product creation is available from Receive goods. Save a new client’s business name and optional contact first; the app selects it and opens Add product automatically. Stock offers only a per-client Add product panel; Dispatch has no catalog creation actions and directs users to Receive goods.
- New products begin at zero stock. Receiving a new product from Stock opens Receive goods with the client and product selected.
- Dispatch has two workflows only: Out to rider and Return.
- Home links directly to Dispatch; Stock links directly to Receive goods.
- Riders are added, renamed, deactivated, and reactivated only in Settings.
- The amount is typed on each dispatch line; it is not a price stored on a product.
- A new client is saved separately from its products; it can exist temporarily without a product while setup continues.
- Movements are never edited or deleted. Correct a movement by adding a signed adjustment with a reason.
- A positive adjustment linked to a rider Out also reduces that Out’s outstanding quantity, preventing a later Return from counting the same stock twice. For goods that never left, use the dedicated reasoned, insert-only “Goods never left” cancellation linked to the source Out.
- Daily reports show Returned and Adjusted quantities so each closing balance reconciles to its opening balance and movements.
- Close Day is a soft close, settled per dispatch line. Each line is split into returned, delivered, cancelled, and still with rider; delivered goods do not change stock.
- Returns created during settlement remain ordinary linked Return movements. Delivery and correction events are append-only; corrections require a reason and never update prior records.
- Later dispatches entered for a rider after that rider's close on the same day remain allowed and are marked “Added after close”.
- Close Day tracks goods only. Paid, who paid, and who owes are deferred to the Expenses and Who owes phases.
- Roles are Manager, Inventory staff, and Call desk. The database enforces role permissions.
- `UPDATE` is revoked on `movements`, `dispatch_runs`, and `dispatch_run_lines`. Never use upsert or row locks on these tables.

## Product plan

1. Close Day.
2. Expenses.
3. Who owes.
4. Roles.

Multi-state **Locations (states)** is frozen and removed from the active plan. A later, separate simple page may support manual interstate records: stock remaining with the parent state, typed in by hand. Do not build this page until the owners confirm the details.

## Phase status

- Phases C and D: tested by the user; requested fixes are complete in this work.
- Phase E: complete; Home shows separate daily activity figures and on-hand totals grouped by unit.
- Phase F: complete; product setup is inline from Receive goods and Stock, with unit choices and typed units, low-stock controls, optional product codes, zero-stock messaging, and responsive panels.
- Phase H: UI polish and linked dispatch cancellation are implemented. The local migration `20261206000300_linked_dispatch_cancellations.sql` passed the local SQL test, including workspace RLS, rider matching, cancellation balance, and revoked `UPDATE` privileges. It has not been applied to production.
- Phase I: Close Day UI, delivery totals, retry-safe settlement RPC, append-only delivery/correction ledger, and SQL tests are prepared locally in migration `20261207000300_close_day_settlements.sql`. The migration has not been applied to production. Local SQL execution remains pending because Supabase CLI/psql are unavailable and Docker access is denied in this workspace.

Keep this document current as work is completed and product decisions are made.
