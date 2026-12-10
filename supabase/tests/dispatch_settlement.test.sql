-- Run with psql against local Supabase after migration 20261207000300.
-- Verifies settlement caps and append-only grants in a rolled-back transaction.
begin;

insert into auth.users (id, aud, role, email, created_at, updated_at)
values ('d5555555-5555-4555-8555-555555555555', 'authenticated', 'authenticated', 'settlement-test@example.invalid', now(), now());
insert into public.workspaces (id, name, created_by)
values ('d6666666-6666-4666-8666-666666666666', 'Settlement test', 'd5555555-5555-4555-8555-555555555555');
insert into public.members (workspace_id, user_id, role)
values ('d6666666-6666-4666-8666-666666666666', 'd5555555-5555-4555-8555-555555555555', 'owner');
insert into public.clients (id, workspace_id, name)
values ('d7777777-7777-4777-8777-777777777777', 'd6666666-6666-4666-8666-666666666666', 'Settlement client');
insert into public.items (id, workspace_id, client_id, name, unit)
values ('d8888888-8888-4888-8888-888888888888', 'd6666666-6666-4666-8666-666666666666', 'd7777777-7777-4777-8777-777777777777', 'Settlement item', 'pieces');
insert into public.riders (id, workspace_id, name)
values ('daaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'd6666666-6666-4666-8666-666666666666', 'Rider A');
insert into public.dispatch_runs (id, workspace_id, rider_id)
values ('dbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'd6666666-6666-4666-8666-666666666666', 'daaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
insert into public.movements (id, workspace_id, item_id, user_id, type, qty)
values ('d9999999-9999-4999-8999-999999999990', 'd6666666-6666-4666-8666-666666666666', 'd8888888-8888-4888-8888-888888888888', 'd5555555-5555-4555-8555-555555555555', 'in', 10);
insert into public.movements (id, workspace_id, item_id, user_id, type, qty, rider_id, run_id)
values
  ('d9999999-9999-4999-8999-999999999991', 'd6666666-6666-4666-8666-666666666666', 'd8888888-8888-4888-8888-888888888888', 'd5555555-5555-4555-8555-555555555555', 'out', 5, 'daaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'dbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'),
  ('d9999999-9999-4999-8999-999999999992', 'd6666666-6666-4666-8666-666666666666', 'd8888888-8888-4888-8888-888888888888', 'd5555555-5555-4555-8555-555555555555', 'out', 3, 'daaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'dbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'),
  ('d9999999-9999-4999-8999-999999999993', 'd6666666-6666-4666-8666-666666666666', 'd8888888-8888-4888-8888-888888888888', 'd5555555-5555-4555-8555-555555555555', 'out', 2, 'daaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'dbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1');
insert into public.dispatch_run_lines (id, workspace_id, run_id, movement_id) values
  ('dccccccc-cccc-4ccc-8ccc-ccccccccccc1', 'd6666666-6666-4666-8666-666666666666', 'dbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'd9999999-9999-4999-8999-999999999991'),
  ('dccccccc-cccc-4ccc-8ccc-ccccccccccc2', 'd6666666-6666-4666-8666-666666666666', 'dbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'd9999999-9999-4999-8999-999999999992'),
  ('dccccccc-cccc-4ccc-8ccc-ccccccccccc3', 'd6666666-6666-4666-8666-666666666666', 'dbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'd9999999-9999-4999-8999-999999999993');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'd5555555-5555-4555-8555-555555555555', true);

select public.record_dispatch_settlement(
  'd6666666-6666-4666-8666-666666666666', 'dccccccc-cccc-4ccc-8ccc-ccccccccccc1', 1, 4,
  'deeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', 'deeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', now(), null, null
);
-- Exact duplicate retry is idempotent before checking remaining quantity.
select public.record_dispatch_settlement(
  'd6666666-6666-4666-8666-666666666666', 'dccccccc-cccc-4ccc-8ccc-ccccccccccc1', 1, 4,
  'deeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', 'deeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', now(), null, null
);
do $$ begin
  if (select count(*) from public.movements where id = 'deeeeeee-eeee-4eee-8eee-eeeeeeeeeee1') <> 1
     or (select count(*) from public.dispatch_delivery_events where id = 'deeeeeee-eeee-4eee-8eee-eeeeeeeeeee2') <> 1 then
    raise exception 'Duplicate settlement retry created duplicate ledger rows';
  end if;
  raise notice 'PASS: exact settlement retry is idempotent';
end $$;

-- A settlement correction is append-only and requires a reason.
do $$ begin
  begin
    perform public.record_dispatch_settlement(
      'd6666666-6666-4666-8666-666666666666', 'dccccccc-cccc-4ccc-8ccc-ccccccccccc1', 0, -1,
      'deeeeeee-eeee-4eee-8eee-eeeeeeeeeee8', 'deeeeeee-eeee-4eee-8eee-eeeeeeeeeee9', now(), 'deeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', null
    );
    raise exception 'Reasonless settlement correction unexpectedly succeeded';
  exception when check_violation then raise notice 'PASS: settlement correction requires a reason';
  end;
end $$;
select public.record_dispatch_settlement(
  'd6666666-6666-4666-8666-666666666666', 'dccccccc-cccc-4ccc-8ccc-ccccccccccc1', 0, -1,
  'deeeeeee-eeee-4eee-8eee-eeeeeeeeeee8', 'deeeeeee-eeee-4eee-8eee-eeeeeeeeeee9', now(), 'deeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 'Customer confirmed one fewer delivered piece'
);

-- Delivered quantity cannot exceed the source Out quantity.
do $$ begin
  begin
    perform public.record_dispatch_settlement(
      'd6666666-6666-4666-8666-666666666666', 'dccccccc-cccc-4ccc-8ccc-ccccccccccc2', 0, 4,
      'deeeeeee-eeee-4eee-8eee-eeeeeeeeeee3', 'deeeeeee-eeee-4eee-8eee-eeeeeeeeeee4', now(), null, null
    );
    raise exception 'Over-delivery unexpectedly succeeded';
  exception when check_violation then raise notice 'PASS: rider cannot be settled for more than went out';
  end;
end $$;

-- A cancellation consumes the line's full quantity and leaves none deliverable.
insert into public.movements (id, workspace_id, item_id, user_id, type, qty, rider_id, corrects_movement_id, cancels_dispatch, note)
values ('deeeeeee-eeee-4eee-8eee-eeeeeeeeeee5', 'd6666666-6666-4666-8666-666666666666', 'd8888888-8888-4888-8888-888888888888', 'd5555555-5555-4555-8555-555555555555', 'adjust', 2, 'daaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'd9999999-9999-4999-8999-999999999993', true, 'Goods never left; full dispatch cancelled.');
do $$ begin
  begin
    perform public.record_dispatch_settlement(
      'd6666666-6666-4666-8666-666666666666', 'dccccccc-cccc-4ccc-8ccc-ccccccccccc3', 0, 1,
      'deeeeeee-eeee-4eee-8eee-eeeeeeeeeee6', 'deeeeeee-eeee-4eee-8eee-eeeeeeeeeee7', now(), null, null
    );
    raise exception 'Cancelled goods were unexpectedly delivered';
  exception when check_violation then raise notice 'PASS: cancelled goods cannot be delivered';
  end;
end $$;

do $$
declare privilege_table text;
begin
  foreach privilege_table in array array[
    'public.dispatch_delivery_events', 'public.dispatch_line_balances', 'public.movements', 'public.dispatch_runs', 'public.dispatch_run_lines'
  ] loop
    if has_table_privilege('authenticated', privilege_table, 'UPDATE') then
      raise exception 'UPDATE must be revoked on %', privilege_table;
    end if;
  end loop;
  raise notice 'PASS: UPDATE remains revoked on append-only ledgers';
  if (select count(*) from public.movements where type = 'return' and source_movement_id = 'd9999999-9999-4999-8999-999999999991') <> 1
     or (select count(*) from public.dispatch_delivery_events where dispatch_line_id = 'dccccccc-cccc-4ccc-8ccc-ccccccccccc1' and qty_delta = 4) <> 1 then
    raise exception 'Settlement did not atomically create its Return and delivery records';
  end if;
  raise notice 'PASS: settlement records the Return movement and delivery event';
end $$;

do $$ begin
  if not (select reloptions @> array['security_invoker=true'] from pg_class where oid = 'public.dispatch_line_balances'::regclass) then
    raise exception 'dispatch_line_balances must use security_invoker';
  end if;
  if exists (select 1 from public.dispatch_line_balances where workspace_id <> 'd6666666-6666-4666-8666-666666666666') then
    raise exception 'dispatch_line_balances exposed a different workspace';
  end if;
  raise notice 'PASS: balance view is security invoker and workspace scoped';
end $$;

-- Supplied Close Day regression: Out 2, linked Return 2, zero close event.
insert into public.movements (id, workspace_id, item_id, user_id, type, qty, rider_id, run_id)
values ('5b96af40-d16d-4dfe-b7e2-c619a31c236c', 'd6666666-6666-4666-8666-666666666666', 'd8888888-8888-4888-8888-888888888888', 'd5555555-5555-4555-8555-555555555555', 'out', 2, 'daaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'dbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1');
insert into public.dispatch_run_lines (id, workspace_id, run_id, movement_id)
values ('030711d6-0ccc-4c44-835d-18e2450ad3b2', 'd6666666-6666-4666-8666-666666666666', 'dbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '5b96af40-d16d-4dfe-b7e2-c619a31c236c');
insert into public.movements (id, workspace_id, item_id, user_id, type, qty, rider_id, run_id, source_movement_id, created_at, device_time)
values ('ec30e788-a4c0-4e1d-9c21-aa301d842dd7', 'd6666666-6666-4666-8666-666666666666', 'd8888888-8888-4888-8888-888888888888', 'd5555555-5555-4555-8555-555555555555', 'return', 2, 'daaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'dbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '5b96af40-d16d-4dfe-b7e2-c619a31c236c', '2026-12-09 22:45:05+00', '2026-12-09 22:45:05+00');
insert into public.dispatch_delivery_events (id, workspace_id, dispatch_line_id, qty_delta, event_type, created_at, device_time)
values ('ef30e788-a4c0-4e1d-9c21-aa301d842dd7', 'd6666666-6666-4666-8666-666666666666', '030711d6-0ccc-4c44-835d-18e2450ad3b2', 0, 'close', '2026-12-09 22:45:10+00', '2026-12-09 22:45:05+00');
do $$ begin
  if not exists (select 1 from public.dispatch_line_balances where dispatch_line_id = '030711d6-0ccc-4c44-835d-18e2450ad3b2' and returned = 2 and remaining = 0) then
    raise exception 'Supplied fully returned line did not resolve to zero remaining';
  end if;
  raise notice 'PASS: supplied Close Day line is settled';
end $$;

rollback;
