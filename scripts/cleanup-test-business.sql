-- Supabase SQL Editor version. No psql commands are used.
-- Set the workspace UUID once below. The Apply section is commented out by
-- default, so running this file as-is only prints the dry-run counts.

-- WORKSPACE INPUT: replace this UUID before running either section.
DO $set_cleanup_target$
BEGIN
  PERFORM set_config(
    'app.cleanup_workspace_id',
    'REPLACE-WITH-WORKSPACE-UUID',
    false
  );
END;
$set_cleanup_target$;

DO $check_cleanup_target$
DECLARE
  target uuid := current_setting('app.cleanup_workspace_id')::uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.workspaces AS w WHERE w.id = target) THEN
    RAISE EXCEPTION 'Workspace % does not exist; no counts were queried', target;
  END IF;
END;
$check_cleanup_target$;

-- SECTION 1 — DRY RUN. Run the file as-is. It only reads data and prints
-- the seven row counts; the Apply section below is commented out.
SELECT table_name, row_count
FROM (
  SELECT 'dispatch_delivery_events' AS table_name, count(*) AS row_count
  FROM public.dispatch_delivery_events
  WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'dispatch_run_lines', count(*)
  FROM public.dispatch_run_lines
  WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'dispatch_runs', count(*)
  FROM public.dispatch_runs
  WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'movements', count(*)
  FROM public.movements
  WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'riders', count(*)
  FROM public.riders
  WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'items', count(*)
  FROM public.items
  WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'clients', count(*)
  FROM public.clients
  WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
) AS counts
ORDER BY table_name;

/*
SECTION 2 — APPLY. Keep this commented while reviewing the dry-run results.
When ready, replace the workspace-name confirmation below, remove only this
outer comment pair, and run the full file. The input block and dry-run SELECT
will run first, then this guarded deletion transaction.

BEGIN;
SET LOCAL row_security = off;

DO $preflight$
DECLARE
  target uuid := current_setting('app.cleanup_workspace_id')::uuid;
  expected_workspace_name text := '__WORKSPACE_NAME_NOT_ENTERED__';
  actual_workspace_name text;
BEGIN
  SELECT w.name INTO actual_workspace_name
  FROM public.workspaces AS w
  WHERE w.id = target;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workspace % does not exist; cleanup cancelled', target;
  END IF;
  IF expected_workspace_name = '__WORKSPACE_NAME_NOT_ENTERED__' THEN
    RAISE EXCEPTION 'Type the exact workspace name in the confirmation before running cleanup';
  END IF;
  IF actual_workspace_name IS DISTINCT FROM expected_workspace_name THEN
    RAISE EXCEPTION 'Workspace name mismatch. Expected exactly "%", found "%". Cleanup cancelled',
      expected_workspace_name, actual_workspace_name;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.members AS m
    WHERE m.workspace_id = target AND m.role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Workspace % has no owner membership; cleanup cancelled', target;
  END IF;
END;
$preflight$;

-- Counts before deletion, in foreign-key order.
SELECT table_name, row_count
FROM (
  SELECT 'dispatch_delivery_events' AS table_name, count(*) AS row_count FROM public.dispatch_delivery_events WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'dispatch_run_lines', count(*) FROM public.dispatch_run_lines WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'dispatch_runs', count(*) FROM public.dispatch_runs WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'movements', count(*) FROM public.movements WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'riders', count(*) FROM public.riders WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'items', count(*) FROM public.items WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'clients', count(*) FROM public.clients WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
) AS before_counts
ORDER BY table_name;

-- Corrections self-reference earlier events, so delete their leaves first.
DO $delete_delivery_events$
DECLARE
  target uuid := current_setting('app.cleanup_workspace_id')::uuid;
  removed bigint;
BEGIN
  LOOP
    DELETE FROM public.dispatch_delivery_events AS e
    WHERE e.workspace_id = target
      AND NOT EXISTS (
        SELECT 1 FROM public.dispatch_delivery_events AS later
        WHERE later.workspace_id = e.workspace_id
          AND later.corrects_event_id = e.id
      );
    GET DIAGNOSTICS removed = ROW_COUNT;
    EXIT WHEN removed = 0;
  END LOOP;
END;
$delete_delivery_events$;

DELETE FROM public.dispatch_run_lines
WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid;

-- Movements are append-only in normal use. Disable only the delete guard,
-- only for this transaction, and turn it back on before deleting dependents
-- or committing. A rollback restores its pre-transaction trigger state.
ALTER TABLE public.movements DISABLE TRIGGER movements_reject_delete;

DO $delete_movements$
DECLARE
  target uuid := current_setting('app.cleanup_workspace_id')::uuid;
  removed bigint;
BEGIN
  LOOP
    DELETE FROM public.movements AS m
    WHERE m.workspace_id = target
      AND NOT EXISTS (
        SELECT 1 FROM public.movements AS later
        WHERE later.workspace_id = m.workspace_id
          AND (later.source_movement_id = m.id OR later.corrects_movement_id = m.id)
      );
    GET DIAGNOSTICS removed = ROW_COUNT;
    EXIT WHEN removed = 0;
  END LOOP;
END;
$delete_movements$;

ALTER TABLE public.movements ENABLE TRIGGER movements_reject_delete;

-- Movements reference their dispatch run, so runs are removed only after
-- those movements are gone (the FK-safe order for this schema).
DELETE FROM public.dispatch_runs
WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid;
DELETE FROM public.riders
WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid;
DELETE FROM public.items
WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid;
DELETE FROM public.clients
WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid;

-- Counts after deletion, then fail and roll back if anything remains.
SELECT table_name, row_count
FROM (
  SELECT 'dispatch_delivery_events' AS table_name, count(*) AS row_count FROM public.dispatch_delivery_events WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'dispatch_run_lines', count(*) FROM public.dispatch_run_lines WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'dispatch_runs', count(*) FROM public.dispatch_runs WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'movements', count(*) FROM public.movements WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'riders', count(*) FROM public.riders WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'items', count(*) FROM public.items WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
  UNION ALL SELECT 'clients', count(*) FROM public.clients WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid
) AS after_counts
ORDER BY table_name;

DO $postflight$
DECLARE
  target uuid := current_setting('app.cleanup_workspace_id')::uuid;
  table_name text;
  remaining bigint;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'dispatch_delivery_events', 'dispatch_run_lines', 'dispatch_runs',
    'movements', 'riders', 'items', 'clients'
  ] LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE workspace_id = $1', table_name)
      INTO remaining USING target;
    IF remaining <> 0 THEN
      RAISE EXCEPTION 'Cleanup left % rows in public.%; transaction rolled back', remaining, table_name;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.workspaces AS w WHERE w.id = target)
     OR NOT EXISTS (SELECT 1 FROM public.members AS m WHERE m.workspace_id = target AND m.role = 'owner') THEN
    RAISE EXCEPTION 'Workspace or owner membership changed; transaction rolled back';
  END IF;
END;
$postflight$;

COMMIT;
*/
