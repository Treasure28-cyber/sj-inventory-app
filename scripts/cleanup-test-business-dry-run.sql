\set ON_ERROR_STOP on
\set QUIET 1
\if :{?target_workspace}
\else
  \echo "Refusing count query: pass -v target_workspace=<workspace UUID>."
  \quit 3
\endif

SELECT EXISTS (
  SELECT 1 FROM public.workspaces WHERE id = :'target_workspace'::uuid
) AS cleanup_workspace_exists \gset
\if :cleanup_workspace_exists
\else
  \echo "Workspace does not exist; no counts were queried."
  \quit 3
\endif

BEGIN READ ONLY;
SET LOCAL row_security = off;
SELECT table_name, row_count
FROM (
  SELECT 'movements' AS table_name, count(*) AS row_count FROM public.movements WHERE workspace_id = :'target_workspace'::uuid
  UNION ALL SELECT 'dispatch_runs', count(*) FROM public.dispatch_runs WHERE workspace_id = :'target_workspace'::uuid
  UNION ALL SELECT 'dispatch_run_lines', count(*) FROM public.dispatch_run_lines WHERE workspace_id = :'target_workspace'::uuid
  UNION ALL SELECT 'dispatch_delivery_events', count(*) FROM public.dispatch_delivery_events WHERE workspace_id = :'target_workspace'::uuid
  UNION ALL SELECT 'riders', count(*) FROM public.riders WHERE workspace_id = :'target_workspace'::uuid
  UNION ALL SELECT 'items', count(*) FROM public.items WHERE workspace_id = :'target_workspace'::uuid
  UNION ALL SELECT 'clients', count(*) FROM public.clients WHERE workspace_id = :'target_workspace'::uuid
) AS counts
ORDER BY table_name;
COMMIT;
