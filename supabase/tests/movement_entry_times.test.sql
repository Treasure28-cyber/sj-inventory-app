-- Run with psql against local Supabase after migration 20261206000300.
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
insert into public.riders (id, workspace_id, name) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '66666666-6666-4666-8666-666666666666', 'Rider A'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', '66666666-6666-4666-8666-666666666666', 'Rider B');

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

-- Validate wrong-rider returns and append-only cancellations at the database
-- boundary. These inserts execute as the member, with movements UPDATE revoked.
insert into public.movements (id, workspace_id, item_id, user_id, type, qty)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '66666666-6666-4666-8666-666666666666', '88888888-8888-4888-8888-888888888888', '55555555-5555-4555-8555-555555555555', 'in', 10);
insert into public.dispatch_runs (id, workspace_id, rider_id)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb6', '66666666-6666-4666-8666-666666666666', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
insert into public.movements (id, workspace_id, item_id, user_id, type, qty, rider_id, run_id)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '66666666-6666-4666-8666-666666666666', '88888888-8888-4888-8888-888888888888', '55555555-5555-4555-8555-555555555555', 'out', 3, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb6');
insert into public.dispatch_run_lines (workspace_id, run_id, movement_id)
values ('66666666-6666-4666-8666-666666666666', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb6', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2');
insert into public.movements (id, workspace_id, item_id, user_id, type, qty, rider_id, run_id)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb7', '66666666-6666-4666-8666-666666666666', '88888888-8888-4888-8888-888888888888', '55555555-5555-4555-8555-555555555555', 'out', 2, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb6');
insert into public.dispatch_run_lines (workspace_id, run_id, movement_id)
values ('66666666-6666-4666-8666-666666666666', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb6', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb7');
-- Simulate an older reasoned +2 correction that has only the legacy note link.
insert into public.movements (id, workspace_id, item_id, user_id, type, qty, note)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb8', '66666666-6666-4666-8666-666666666666', '88888888-8888-4888-8888-888888888888', '55555555-5555-4555-8555-555555555555', 'adjust', 2, E'Correction of Out -2 pieces. Reason: legacy test\n[correction:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb7]');

do $$
declare
  balance numeric;
  append_only_table text;
  restricted_privilege text;
begin
  if not has_table_privilege('authenticated', 'public.movements', 'SELECT') then
    raise exception 'Authenticated lost SELECT on public.movements';
  end if;
  if not has_table_privilege('authenticated', 'public.movement_entry_times', 'SELECT') then
    raise exception 'Authenticated lost SELECT on public.movement_entry_times';
  end if;
  raise notice 'PASS: authenticated has SELECT on movements and movement_entry_times';

  foreach append_only_table in array array[
    'public.movements', 'public.dispatch_runs', 'public.dispatch_run_lines'
  ] loop
    if not has_table_privilege('authenticated', append_only_table, 'SELECT')
       or not has_table_privilege('authenticated', append_only_table, 'INSERT') then
      raise exception 'Authenticated must retain only the required SELECT and INSERT grants on %', append_only_table;
    end if;
    foreach restricted_privilege in array array['UPDATE', 'DELETE', 'TRUNCATE', 'TRIGGER', 'REFERENCES'] loop
      if has_table_privilege('authenticated', append_only_table, restricted_privilege) then
        raise exception 'Authenticated still has % on %', restricted_privilege, append_only_table;
      end if;
      if has_table_privilege('anon', append_only_table, restricted_privilege)
         or has_table_privilege('anon', append_only_table, 'SELECT')
         or has_table_privilege('anon', append_only_table, 'INSERT') then
        raise exception 'Anon still has % on %', restricted_privilege, append_only_table;
      end if;
    end loop;
  end loop;
  raise notice 'PASS: authenticated has only SELECT/INSERT and anon has no access on all append-only tables';

  if has_table_privilege('anon', 'public.members', 'SELECT')
     or has_table_privilege('anon', 'public.members', 'INSERT')
     or has_table_privilege('anon', 'public.members', 'UPDATE')
     or has_table_privilege('anon', 'public.members', 'DELETE')
     or has_table_privilege('anon', 'public.members', 'TRUNCATE')
     or has_table_privilege('anon', 'public.members', 'TRIGGER')
     or has_table_privilege('anon', 'public.members', 'REFERENCES')
     or has_table_privilege('anon', 'public.members', 'MAINTAIN') then
    raise exception 'Anon must have no privileges on public.members';
  end if;
  if has_table_privilege('authenticated', 'public.members', 'TRUNCATE')
     or has_table_privilege('authenticated', 'public.members', 'TRIGGER')
     or has_table_privilege('authenticated', 'public.members', 'REFERENCES')
     or has_table_privilege('authenticated', 'public.members', 'MAINTAIN') then
    raise exception 'Authenticated retains forbidden privileges on public.members';
  end if;
  raise notice 'PASS: member table has no anon access and no forbidden authenticated privileges';

  if has_table_privilege('authenticated', 'public.movements', 'UPDATE')
     or has_table_privilege('authenticated', 'public.dispatch_runs', 'UPDATE')
     or has_table_privilege('authenticated', 'public.dispatch_run_lines', 'UPDATE') then
    raise exception 'Authenticated must not have UPDATE on movements, dispatch_runs, or dispatch_run_lines';
  end if;
  if has_table_privilege('anon', 'public.movements', 'UPDATE')
     or has_table_privilege('anon', 'public.dispatch_runs', 'UPDATE')
     or has_table_privilege('anon', 'public.dispatch_run_lines', 'UPDATE') then
    raise exception 'Anon must not have UPDATE on movements, dispatch_runs, or dispatch_run_lines';
  end if;
  if has_table_privilege('service_role', 'public.movements', 'UPDATE')
     or has_table_privilege('service_role', 'public.dispatch_runs', 'UPDATE')
     or has_table_privilege('service_role', 'public.dispatch_run_lines', 'UPDATE') then
    raise exception 'Service role must not have UPDATE on append-only movement tables';
  end if;

  begin
    insert into public.movements (id, workspace_id, item_id, user_id, type, qty, rider_id, source_movement_id)
    values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3', '66666666-6666-4666-8666-666666666666', '88888888-8888-4888-8888-888888888888', '55555555-5555-4555-8555-555555555555', 'return', 1, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2');
    raise exception 'Wrong-rider Return unexpectedly succeeded';
  exception when check_violation then
    raise notice 'PASS: database rejects a Return from a different rider';
  end;

  insert into public.movements (id, workspace_id, item_id, user_id, type, qty, rider_id, corrects_movement_id, cancels_dispatch, note)
  values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4', '66666666-6666-4666-8666-666666666666', '88888888-8888-4888-8888-888888888888', '55555555-5555-4555-8555-555555555555', 'adjust', 3, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', true, 'Goods never left. Reason: test');

  begin
    insert into public.movements (id, workspace_id, item_id, user_id, type, qty, rider_id, source_movement_id)
    values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5', '66666666-6666-4666-8666-666666666666', '88888888-8888-4888-8888-888888888888', '55555555-5555-4555-8555-555555555555', 'return', 1, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2');
    raise exception 'Return after full cancellation unexpectedly succeeded';
  exception when check_violation then
    raise notice 'PASS: cancelled Out cannot be returned later';
  end;

  begin
    insert into public.movements (id, workspace_id, item_id, user_id, type, qty, rider_id, source_movement_id)
    values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9', '66666666-6666-4666-8666-666666666666', '88888888-8888-4888-8888-888888888888', '55555555-5555-4555-8555-555555555555', 'return', 1, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb7');
    raise exception 'Return after a legacy linked +2 correction unexpectedly succeeded';
  exception when check_violation then
    raise notice 'PASS: legacy linked correction prevents a double-counting Return';
  end;

  select on_hand into balance from public.stock_levels
   where workspace_id = '66666666-6666-4666-8666-666666666666'
     and item_id = '88888888-8888-4888-8888-888888888888';
  if balance <> 13 then
    raise exception 'Expected stock 13 after receipt, Outs, and linked corrections; got %', balance;
  end if;
  raise notice 'PASS: Goods never left restores stock once and UPDATE remains revoked';
end;
$$;

rollback;
