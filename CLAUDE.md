# SJ Inventory

## Project brief

- **Goal:** Record goods coming in from client businesses and going out daily, and show what remains at the end of each day.
- **Users:** One user initially. Design the data model so additional users can be added later without a rewrite.
- **Core rule:** Stock is never edited directly. Stock is calculated from movements: in - out + adjust. Movements are append-only and must never be updated or deleted. Correct mistakes with an adjust movement and a reason.
- **Devices:** Phone and laptop use the same data. The app must work on weak networks: save on the device first and sync when online.
- **Required:** Login, dashboard, record movement, stock per client, history, daily closing report, and export to CSV, Excel, and PDF.
- **Not in scope now:** Barcodes, orders, invoicing, multiple warehouses, and role screens.
- **Style:** White and blue, clean, large tap targets, and fast entry. Fewer clicks beats more features.

## Tech stack

- Next.js App Router with TypeScript
- Tailwind CSS and shadcn/ui
- Supabase for Postgres, Auth, and Row Level Security
- Vercel hosting
- Dexie (IndexedDB) for the offline queue, plus PWA setup
- zod for validation
- papaparse for CSV, exceljs for Excel, and @react-pdf/renderer for PDF
- vitest for logic tests

Check current free-tier limits before relying on them.

## Colors

| Use | Color |
| --- | --- |
| Background | `#FFFFFF` |
| Soft surface (cards, table stripes) | `#EFF6FF` |
| Primary blue (buttons, links, active) | `#2563EB` |
| Dark blue (headings, hover) | `#1E40AF` |
| Border | `#DBEAFE` |
| Text | `#0F172A` |
| Muted text | `#64748B` |
| Warning (low stock only) | `#D97706` |
| Error (blocked out, failed sync) | `#DC2626` |

Stock in uses blue. Stock out uses dark slate. Keep red and amber rare so they mean something.

## Data model

```text
workspaces(id, name)
members(workspace_id, user_id, role) -- role: owner | staff
clients(id, workspace_id, name, contact, created_at)
items(id, workspace_id, client_id, name, sku, unit, reorder_level, created_at)
movements(id uuid made on the device, workspace_id, item_id, user_id,
          type in | out | adjust, qty, reference, destination, note,
          created_at, device_time)

in and out: qty is always positive. adjust: qty can be negative.
view stock_levels: on_hand per item = sum(in) - sum(out) + sum(adjust)
view daily_closing: per date, client, item: opening, in, out, closing
```

Every table carries `workspace_id` from day one. Today there is one workspace with one member. Adding a person later is a new row in `members`, not a rebuild.

## Agent workflow

Run the build prompts one at a time, in order. Test and commit after each prompt before moving on.
