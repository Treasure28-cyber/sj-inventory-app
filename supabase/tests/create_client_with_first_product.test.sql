-- Run with psql against local Supabase after migration 20261206000100.
-- Everything is transaction-scoped and rolled back at the end.
begin;

insert into auth.users (id, aud, role, email, created_at, updated_at)
values
  ('11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'atomic-owner@example.invalid', now(), now()),
  ('33333333-3333-4333-8333-333333333333', 'authenticated', 'authenticated', 'other-owner@example.invalid', now(), now());

insert into public.workspaces (id, name, created_by)
values
  ('22222222-2222-4222-8222-222222222222', 'Atomic create test business', '11111111-1111-4111-8111-111111111111'),
  ('44444444-4444-4444-8444-444444444444', 'Other test business', '33333333-3333-4333-8333-333333333333');

insert into public.members (workspace_id, user_id, role)
values
  ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'owner'),
  ('44444444-4444-4444-8444-444444444444', '33333333-3333-4333-8333-333333333333', 'owner');

-- A code collision during the second insert must roll back the new client too.
insert into public.clients (workspace_id, name)
values ('22222222-2222-4222-8222-222222222222', 'Existing client for duplicate code');
insert into public.items (workspace_id, client_id, name, sku, unit, reorder_level)
select '22222222-2222-4222-8222-222222222222', id, 'Existing product', 'ATOMIC-DUPLICATE-CODE', 'pieces', 5
from public.clients
where workspace_id = '22222222-2222-4222-8222-222222222222'
  and name = 'Existing client for duplicate code';

set local role authenticated;
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';

do $$
declare
  created jsonb;
  unauthorized_client_count integer;
  duplicate_client_count integer;
begin
  created := public.create_client_with_first_product(
    '22222222-2222-4222-8222-222222222222',
    'Authorized client', null, 'Authorized product', 'ATOMIC-OWNER-1', 'pieces', 5
  );
  if created #>> '{client,name}' <> 'Authorized client'
    or created #>> '{item,name}' <> 'Authorized product' then
    raise exception 'Authorized client and product were not both created';
  end if;

  begin
    perform public.create_client_with_first_product(
      '44444444-4444-4444-8444-444444444444',
      'Unauthorized client', null, 'Unauthorized product', 'ATOMIC-OTHER-1', 'pieces', 5
    );
    raise exception 'Expected a non-member call to be rejected';
  exception when insufficient_privilege then
    null;
  end;

  select count(*) into unauthorized_client_count
  from public.clients
  where workspace_id = '44444444-4444-4444-8444-444444444444'
    and name = 'Unauthorized client';
  if unauthorized_client_count <> 0 then
    raise exception 'Unauthorized client row was created';
  end if;

  begin
    perform public.create_client_with_first_product(
      '22222222-2222-4222-8222-222222222222',
      'Client must roll back', null, 'Duplicate code product', 'ATOMIC-DUPLICATE-CODE', 'pieces', 5
    );
    raise exception 'Expected duplicate product code to be rejected';
  exception when unique_violation then
    null;
  end;

  select count(*) into duplicate_client_count
  from public.clients
  where workspace_id = '22222222-2222-4222-8222-222222222222'
    and name = 'Client must roll back';
  if duplicate_client_count <> 0 then
    raise exception 'Client row remained after duplicate product code failure';
  end if;
  raise notice 'PASS: member can create both records; non-member cannot create either record; duplicate product code rolls back the client';
end;
$$;

rollback;
