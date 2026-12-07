-- Append-only ledgers must not expose table-level DDL capabilities through
-- API roles. Authenticated users need only read and append; anon has no access.
revoke all privileges on public.movements, public.dispatch_runs, public.dispatch_run_lines
  from public, anon, authenticated;

grant select, insert on public.movements, public.dispatch_runs, public.dispatch_run_lines
  to authenticated;

-- Preserve the explicit no-update invariant for the privileged API role too.
revoke update on public.movements, public.dispatch_runs, public.dispatch_run_lines
  from service_role;
