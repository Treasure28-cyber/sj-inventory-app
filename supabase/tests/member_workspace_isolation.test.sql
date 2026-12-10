-- Run after 20261208000100_harden_workspace_members_and_public_grants.sql.
-- Exercises member write policies, first-owner setup, and tenant read isolation.
begin;

insert into auth.users (id, aud, role, email, created_at, updated_at) values
  ('81000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'owner-a@example.invalid', now(), now()),
  ('81000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'owner-b@example.invalid', now(), now()),
  ('81000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'staff-a@example.invalid', now(), now());

insert into public.workspaces (id, name, created_by) values
  ('82000000-0000-4000-8000-000000000001', 'Workspace A', '81000000-0000-4000-8000-000000000001'),
  ('82000000-0000-4000-8000-000000000002', 'Workspace B', '81000000-0000-4000-8000-000000000002');

-- Seed tenant-owned fixtures with the test role before exercising RLS as A.
insert into public.clients (id, workspace_id, name) values
  ('83000000-0000-4000-8000-000000000001', '82000000-0000-4000-8000-000000000001', 'Client A'),
  ('83000000-0000-4000-8000-000000000002', '82000000-0000-4000-8000-000000000002', 'Client B');
insert into public.items (id, workspace_id, client_id, name, unit) values
  ('84000000-0000-4000-8000-000000000002', '82000000-0000-4000-8000-000000000002', '83000000-0000-4000-8000-000000000002', 'Item B', 'pieces');
insert into public.members (workspace_id, user_id, role)
values ('82000000-0000-4000-8000-000000000002', '81000000-0000-4000-8000-000000000002', 'owner');
insert into public.movements (id, workspace_id, item_id, user_id, type, qty)
values ('85000000-0000-4000-8000-000000000002', '82000000-0000-4000-8000-000000000002', '84000000-0000-4000-8000-000000000002', '81000000-0000-4000-8000-000000000002', 'in', 1);

set local role authenticated;
select set_config('request.jwt.claim.sub', '81000000-0000-4000-8000-000000000001', true);

-- Creator can establish their own first owner once.
insert into public.members (workspace_id, user_id, role)
values ('82000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000001', 'owner');
do $$ begin
  if not exists (
    select 1 from public.members
    where workspace_id = '82000000-0000-4000-8000-000000000001'
      and user_id = '81000000-0000-4000-8000-000000000001'
      and role = 'owner'
  ) then
    raise exception 'Creator could not establish the first owner membership';
  end if;
  raise notice 'PASS: creator can establish the first owner';
end $$;

do $$ begin
  begin
    insert into public.members (workspace_id, user_id, role)
    values ('82000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000001', 'owner');
    raise exception 'Second first-owner membership unexpectedly succeeded';
  exception when unique_violation or insufficient_privilege then
    raise notice 'PASS: a second first-owner membership is rejected';
  end;
end $$;

do $$ begin
  if exists (select 1 from public.clients where workspace_id = '82000000-0000-4000-8000-000000000002') then
    raise exception 'Workspace A user read workspace B data';
  end if;
  raise notice 'PASS: workspace A cannot read workspace B clients';
  if exists (select 1 from public.members where workspace_id = '82000000-0000-4000-8000-000000000002') then
    raise exception 'Workspace A user read workspace B members';
  end if;
  raise notice 'PASS: workspace A cannot read workspace B members';
  if exists (select 1 from public.movements where workspace_id = '82000000-0000-4000-8000-000000000002') then
    raise exception 'Workspace A user read workspace B movements';
  end if;
  raise notice 'PASS: workspace A cannot read workspace B movements';
end $$;

-- An owner may add a staff member to their own workspace.
insert into public.members (workspace_id, user_id, role)
values ('82000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000003', 'staff');
do $$ begin
  if not exists (select 1 from public.members where workspace_id = '82000000-0000-4000-8000-000000000001' and user_id = '81000000-0000-4000-8000-000000000003' and role = 'staff') then
    raise exception 'Workspace A owner could not add a staff member';
  end if;
  raise notice 'PASS: workspace A owner can add staff to workspace A';
end $$;

-- Cross-workspace insert is rejected by WITH CHECK.
do $$ begin
  begin
    insert into public.members (workspace_id, user_id, role)
    values ('82000000-0000-4000-8000-000000000002', '81000000-0000-4000-8000-000000000003', 'staff');
    raise exception 'Cross-workspace member insert unexpectedly succeeded';
  exception when insufficient_privilege then raise notice 'PASS: cross-workspace insert rejected';
  end;
end $$;

-- Update and delete target an existing B member while acting as A owner.
reset role;
insert into public.members (workspace_id, user_id, role)
values ('82000000-0000-4000-8000-000000000002', '81000000-0000-4000-8000-000000000003', 'staff');
set local role authenticated;
select set_config('request.jwt.claim.sub', '81000000-0000-4000-8000-000000000001', true);

do $$ declare changed integer; begin
  begin
    update public.members set role = 'owner'
     where workspace_id = '82000000-0000-4000-8000-000000000002'
       and user_id = '81000000-0000-4000-8000-000000000003';
    get diagnostics changed = row_count;
    if changed <> 0 then raise exception 'Cross-workspace member update unexpectedly changed a row'; end if;
    raise notice 'PASS: cross-workspace update affects zero rows';
  exception when insufficient_privilege then
    raise notice 'PASS: cross-workspace update rejected with 42501';
  end;
end $$;

do $$ declare changed integer; begin
  begin
    delete from public.members
     where workspace_id = '82000000-0000-4000-8000-000000000002'
       and user_id = '81000000-0000-4000-8000-000000000003';
    get diagnostics changed = row_count;
    if changed <> 0 then raise exception 'Cross-workspace member delete unexpectedly removed a row'; end if;
    raise notice 'PASS: cross-workspace delete affects zero rows';
  exception when insufficient_privilege then
    raise notice 'PASS: cross-workspace delete rejected with 42501';
  end;
end $$;

rollback;
