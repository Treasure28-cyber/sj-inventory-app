-- Read-only Supabase SQL Editor query. Replace the workspace UUID once.
WITH target AS (
  SELECT 'REPLACE-WITH-WORKSPACE-UUID'::uuid AS workspace_id
),
expected_triggers(table_name, trigger_name) AS (
  VALUES
    ('movements', 'movements_validate_before_insert'),
    ('movements', 'movements_require_rider_before_insert'),
    ('movements', 'movements_validate_return_before_insert'),
    ('movements', 'movements_validate_cancellation_before_insert'),
    ('movements', 'movements_validate_return_reversal_before_insert'),
    ('movements', 'movements_reject_update'),
    ('movements', 'movements_reject_delete'),
    ('dispatch_delivery_events', 'dispatch_delivery_event_validate_before_insert')
),
trigger_checks AS (
  SELECT
    'trigger'::text AS check_type,
    e.table_name || '.' || e.trigger_name AS check_name,
    CASE
      WHEN t.oid IS NULL THEN 'MISSING'
      WHEN t.tgenabled IN ('O', 'A') THEN 'ENABLED'
      ELSE 'DISABLED OR REPLICA ONLY'
    END AS result
  FROM expected_triggers AS e
  LEFT JOIN pg_catalog.pg_trigger AS t
    ON t.tgrelid = pg_catalog.to_regclass('public.' || e.table_name)
   AND t.tgname = e.trigger_name
   AND NOT t.tgisinternal
),
table_counts AS (
  SELECT 'dispatch_delivery_events'::text AS table_name, count(*) AS row_count FROM public.dispatch_delivery_events AS t CROSS JOIN target WHERE t.workspace_id = target.workspace_id
  UNION ALL SELECT 'dispatch_run_lines', count(*) FROM public.dispatch_run_lines AS t CROSS JOIN target WHERE t.workspace_id = target.workspace_id
  UNION ALL SELECT 'dispatch_runs', count(*) FROM public.dispatch_runs AS t CROSS JOIN target WHERE t.workspace_id = target.workspace_id
  UNION ALL SELECT 'movements', count(*) FROM public.movements AS t CROSS JOIN target WHERE t.workspace_id = target.workspace_id
  UNION ALL SELECT 'riders', count(*) FROM public.riders AS t CROSS JOIN target WHERE t.workspace_id = target.workspace_id
  UNION ALL SELECT 'items', count(*) FROM public.items AS t CROSS JOIN target WHERE t.workspace_id = target.workspace_id
  UNION ALL SELECT 'clients', count(*) FROM public.clients AS t CROSS JOIN target WHERE t.workspace_id = target.workspace_id
)
SELECT check_type, check_name, result
FROM (
  SELECT 'workspace'::text AS check_type, target.workspace_id::text AS check_name,
    CASE WHEN EXISTS (SELECT 1 FROM public.workspaces AS w WHERE w.id = target.workspace_id)
      THEN 'FOUND' ELSE 'MISSING' END AS result
  FROM target
  UNION ALL
  SELECT check_type, check_name, result FROM trigger_checks
) AS checks
UNION ALL
SELECT 'row count', table_name, row_count::text
FROM table_counts
ORDER BY check_type, check_name;
