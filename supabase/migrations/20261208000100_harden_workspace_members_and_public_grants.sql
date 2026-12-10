-- Prepared security migration. Review and apply only after owner approval.

drop policy if exists "users can create their initial owner membership" on public.members;
drop policy if exists "owners can add workspace members" on public.members;
drop policy if exists "owners can change member roles" on public.members;
drop policy if exists "owners can remove workspace members" on public.members;

create policy "users can create their initial owner membership" on public.members
  for insert to authenticated with check (
    members.user_id = (select auth.uid())
    and members.role = 'owner'
    and public.is_workspace_creator(members.workspace_id)
    and not exists (
      select 1 from public.members as existing
      where existing.workspace_id = members.workspace_id
    )
  );

create policy "owners can add workspace members" on public.members
  for insert to authenticated with check (
    members.role = 'staff'
    and exists (
      select 1 from public.members as owner_member
      where owner_member.workspace_id = members.workspace_id
        and owner_member.user_id = (select auth.uid())
        and owner_member.role = 'owner'
    )
  );

create policy "owners can change member roles" on public.members
  for update to authenticated
  using (exists (
    select 1 from public.members as owner_member
    where owner_member.workspace_id = members.workspace_id
      and owner_member.user_id = (select auth.uid())
      and owner_member.role = 'owner'
  ))
  with check (exists (
    select 1 from public.members as owner_member
    where owner_member.workspace_id = members.workspace_id
      and owner_member.user_id = (select auth.uid())
      and owner_member.role = 'owner'
  ));

create policy "owners can remove workspace members" on public.members
  for delete to authenticated using (exists (
    select 1 from public.members as owner_member
    where owner_member.workspace_id = members.workspace_id
      and owner_member.user_id = (select auth.uid())
      and owner_member.role = 'owner'
  ));

-- Remove every current table/view privilege from the API roles, including
-- privileges outside PostgreSQL's ALL TABLES shorthand. Regrant app access.
revoke all privileges on all tables in schema public from anon, authenticated;

-- MAINTAIN is a PostgreSQL 17 privilege, so issue it separately for every
-- relation to support servers where ALL PRIVILEGES does not include it.
do $migration$
declare object_row record;
begin
  for object_row in
    select n.nspname as schema_name, c.relname as object_name
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
  loop
    execute format('revoke MAINTAIN on table %I.%I from anon, authenticated',
      object_row.schema_name, object_row.object_name);
  end loop;
end
$migration$;

grant select, insert, update, delete on public.workspaces to authenticated;
grant select, insert, update, delete on public.members to authenticated;
grant select, insert, update, delete on public.clients to authenticated;
grant select, insert, update, delete on public.items to authenticated;
grant select, insert on public.movements to authenticated;
grant select on public.stock_levels, public.daily_closing to authenticated;
grant select, insert, update, delete on public.riders to authenticated;
grant select, insert on public.dispatch_runs, public.dispatch_run_lines,
  public.dispatch_delivery_events to authenticated;
grant select on public.movement_entry_times, public.dispatch_delivery_entry_times
  to authenticated;

-- API roles receive no schema-level create/usage expansion; default table
-- privileges are reset so future public tables/views start closed.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

