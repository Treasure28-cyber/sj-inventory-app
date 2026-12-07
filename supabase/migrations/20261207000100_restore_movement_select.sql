-- The entry-time view runs as the caller, so authenticated needs SELECT on
-- both the view and its underlying table. Reassert these grants after the
-- Phase H view replacement and refresh PostgREST's schema cache.
grant select on public.movements to authenticated;
grant select on public.movement_entry_times to authenticated;

-- Keep the movement and dispatch ledgers insert-only.
revoke update on public.movements, public.dispatch_runs, public.dispatch_run_lines
  from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
