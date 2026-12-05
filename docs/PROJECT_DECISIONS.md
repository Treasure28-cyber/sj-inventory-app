# Project decisions and plan

This file records product, workflow, and database decisions for SJ Inventory. Update it when a decision changes or a phase is completed.

## Stock rule

**On hand = In - Out + Returns + signed adjustments.**

## Decisions to date

- Receive goods is its own page.
- Dispatch has two workflows only: Out to rider and Return.
- Riders are added, renamed, deactivated, and reactivated only in Settings.
- The amount is typed on each dispatch line; it is not a price stored on a product.
- A new client requires a first product, and both are saved together.
- Movements are never edited or deleted. Correct a movement by adding a signed adjustment with a reason.
- Close Day is a soft close: it records per-rider settlement, and later entries are marked “added after close”.
- Roles are Manager, Inventory staff, and Call desk. The database enforces role permissions.
- `UPDATE` is revoked on `movements`, `dispatch_runs`, and `dispatch_run_lines`. Never use upsert or row locks on these tables.

## Product plan

1. Phase F: improve the Add product form (empty unit field with a useful placeholder; clear labels and responsive spacing).
2. Locations (states), after Phase F and before Close Day.
3. Close Day.
4. Expenses.
5. Who owes.
6. Roles.

## Phase status

- Phases C and D: tested by the user; requested fixes are complete in this work.
- Phase E: complete; Home shows separate daily activity figures and on-hand totals grouped by unit.
- Phase F: complete; Add product starts with an empty unit and has a guided placeholder, labels, and responsive layout.

Keep this document current as work is completed and product decisions are made.
