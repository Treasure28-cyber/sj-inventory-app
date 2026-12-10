\set ON_ERROR_STOP on
\if :{?target_workspace}
\else
  \echo "Refusing cleanup: pass -v target_workspace=<workspace UUID>."
  \quit 3
\endif

BEGIN;
SET LOCAL row_security = off;
SELECT set_config('app.cleanup_workspace_id', :'target_workspace', true);

DO $preflight$
DECLARE
  target uuid := current_setting('app.cleanup_workspace_id')::uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id = target) THEN
    RAISE EXCEPTION 'Workspace % does not exist; cleanup cancelled', target;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.members m WHERE m.workspace_id = target AND m.role = 'owner') THEN
    RAISE EXCEPTION 'Workspace % has no owner membership; cleanup cancelled', target;
  END IF;
END
$preflight$;

DO $before_counts$
DECLARE
  target uuid := current_setting('app.cleanup_workspace_id')::uuid;
  table_name text;
  row_count bigint;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'dispatch_delivery_events', 'dispatch_run_lines', 'dispatch_runs',
    'movements', 'riders', 'items', 'clients'
  ] LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE workspace_id = $1', table_name)
      INTO row_count USING target;
    RAISE NOTICE 'BEFORE %: % rows', table_name, row_count;
  END LOOP;
END
$before_counts$;

-- Remove latest settlement corrections first so self-referencing append-only events can be deleted safely.
DO $delete_events$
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
END
$delete_events$;

DELETE FROM public.dispatch_run_lines WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid;

-- Returns and corrections reference earlier movements; repeatedly delete unreferenced leaves first.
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
END
$delete_movements$;

DELETE FROM public.dispatch_runs WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid;
DELETE FROM public.riders WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid;
DELETE FROM public.items WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid;
DELETE FROM public.clients WHERE workspace_id = current_setting('app.cleanup_workspace_id')::uuid;

DO $after_counts$
DECLARE
  target uuid := current_setting('app.cleanup_workspace_id')::uuid;
  table_name text;
  row_count bigint;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'dispatch_delivery_events', 'dispatch_run_lines', 'dispatch_runs',
    'movements', 'riders', 'items', 'clients'
  ] LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE workspace_id = $1', table_name)
      INTO row_count USING target;
    RAISE NOTICE 'AFTER  %: % rows', table_name, row_count;
    IF row_count <> 0 THEN
      RAISE EXCEPTION 'Cleanup left % rows in public.%; rolling back', row_count, table_name;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.workspaces w WHERE w.id = target)
     OR NOT EXISTS (SELECT 1 FROM public.members m WHERE m.workspace_id = target AND m.role = 'owner') THEN
    RAISE EXCEPTION 'Workspace or owner membership changed; rolling back';
  END IF;
END
$after_counts$;

COMMIT;
