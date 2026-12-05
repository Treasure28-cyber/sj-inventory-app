-- Run with psql against local Supabase after migration 20261206000200.
-- The test rows are temporary and the transaction is rolled back.
begin;

insert into auth.users (id, aud, role, email, created_at, updated_at)
values ('55555555-5555-4555-8555-555555555555', 'authenticated', 'authenticated', 'entry-time-test@example.invalid', now(), now());
insert into public.workspaces (id, name, created_by)
values ('66666666-6666-4666-8666-666666666666', 'Entry time test', '55555555-5555-4555-8555-555555555555');
insert into public.members (workspace_id, user_id, role)
values ('66666666-6666-4666-8666-666666666666', '55555555-5555-4555-8555-555555555555', 'owner');
insert into public.clients (id, workspace_id, name)
values ('77777777-7777-4777-8777-777777777777', '66666666-6666-4666-8666-666666666666', 'Entry time client');
insert into public.items (id, workspace_id, client_id, name, unit)
values ('88888888-8888-4888-8888-888888888888', '66666666-6666-4666-8666-666666666666', '77777777-7777-4777-8777-777777777777', 'Entry time product', 'pieces');
insert into auth.users (id, aud, role, email, created_at, updated_at)
values ('55555555-5555-4555-8555-555555555556', 'authenticated', 'authenticated', 'other-entry-time-test@example.invalid', now(), now());
insert into public.workspaces (id, name, created_by)
values ('66666666-6666-4666-8666-666666666667', 'Other entry time test', '55555555-5555-4555-8555-555555555556');
insert into public.members (workspace_id, user_id, role)
values ('66666666-6666-4666-8666-666666666667', '55555555-5555-4555-8555-555555555556', 'owner');
insert into public.clients (id, workspace_id, name)
values ('77777777-7777-4777-8777-777777777778', '66666666-6666-4666-8666-666666666667', 'Other entry time client');
insert into public.items (id, workspace_id, client_id, name, unit)
values ('88888888-8888-4888-8888-888888888889', '66666666-6666-4666-8666-666666666667', '77777777-7777-4777-8777-777777777778', 'Other entry time product', 'pieces');

insert into public.movements (id, workspace_id, item_id, user_id, type, qty, created_at, device_time)
values
  ('99999999-9999-4999-8999-999999999991', '66666666-6666-4666-8666-666666666666', '88888888-8888-4888-8888-888888888888', '55555555-5555-4555-8555-555555555555', 'in', 1, '2026-12-01 08:00:00+00', '2026-12-04 11:00:00+00'),
  ('99999999-9999-4999-8999-999999999992', '66666666-6666-4666-8666-666666666666', '88888888-8888-4888-8888-888888888888', '55555555-5555-4555-8555-555555555555', 'in', 1, '2026-12-03 10:00:00+00', null),
  ('99999999-9999-4999-8999-999999999993', '66666666-6666-4666-8666-666666666666', '88888888-8888-4888-8888-888888888888', '55555555-5555-4555-8555-555555555555', 'in', 1, '2026-12-05 12:00:00+00', '2026-12-02 09:00:00+00');
insert into public.movements (id, workspace_id, item_id, user_id, type, qty, created_at, device_time)
values ('99999999-9999-4999-8999-999999999994', '66666666-6666-4666-8666-666666666667', '88888888-8888-4888-8888-888888888889', '55555555-5555-4555-8555-555555555556', 'in', 5, now(), now());

do $$
declare
  actual_ids uuid[];
  expected_ids uuid[] := array[
    '99999999-9999-4999-8999-999999999991'::uuid,
    '99999999-9999-4999-8999-999999999992'::uuid,
    '99999999-9999-4999-8999-999999999993'::uuid
  ];
begin
  select array_agg(id order by entry_time desc)
    into actual_ids
    from public.movement_entry_times
   where workspace_id = '66666666-6666-4666-8666-666666666666';
  if actual_ids is distinct from expected_ids then
    raise exception 'Wrong entry-time order: expected %, got %', expected_ids, actual_ids;
  end if;
  raise notice 'PASS: entry time sorts newest first and NULL device_time falls back to created_at';
end;
$$;

-- Exercise the view as a signed-in member. security_invoker must preserve the
-- movements table's workspace RLS policy instead of exposing other tenants.
set local role authenticated;
select set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);

do $$
declare
  own_workspace_rows integer;
  other_workspace_rows integer;
  invoker_security boolean;
begin
  select coalesce('security_invoker=true' = any(c.reloptions), false)
    into invoker_security
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'movement_entry_times';
  if not invoker_security then
    raise exception 'movement_entry_times must use security_invoker';
  end if;

  select count(*) into own_workspace_rows
    from public.movement_entry_times
   where workspace_id = '66666666-6666-4666-8666-666666666666';
  if own_workspace_rows <> 3 then
    raise exception 'Expected to read 3 movements from the member business, got %', own_workspace_rows;
  end if;

  select count(*) into other_workspace_rows
    from public.movement_entry_times
   where workspace_id = '66666666-6666-4666-8666-666666666667';
  if other_workspace_rows <> 0 then
    raise exception 'RLS leak: user read % movements from another business', other_workspace_rows;
  end if;
  raise notice 'PASS: security_invoker view exposes member movements and hides other businesses';
end;
$$;

rollback;
