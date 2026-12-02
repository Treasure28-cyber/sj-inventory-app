-- SJ Inventory core schema. Apply with `supabase db push` or the Supabase SQL editor.
create extension if not exists pgcrypto with schema extensions;

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create table public.members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'staff' check (role in ('owner', 'staff')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create table public.clients (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  contact text,
  created_at timestamptz not null default now(),
  unique (workspace_id, id), unique (workspace_id, name)
);
create table public.items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  client_id uuid not null,
  name text not null check (length(trim(name)) > 0),
  sku text,
  unit text not null default 'units' check (length(trim(unit)) > 0),
  reorder_level numeric(14, 3) not null default 0 check (reorder_level >= 0),
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, client_id) references public.clients(workspace_id, id) on delete cascade,
  unique (workspace_id, client_id, name), unique (workspace_id, sku)
);
create table public.movements (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  item_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users(id),
  type text not null check (type in ('in', 'out', 'adjust')),
  qty numeric(14, 3) not null,
  reference text, destination text, note text,
  created_at timestamptz not null default now(),
  device_time timestamptz,
  foreign key (workspace_id, item_id) references public.items(workspace_id, id),
  check ((type in ('in', 'out') and qty > 0)
      or (type = 'adjust' and qty <> 0 and length(trim(coalesce(note, ''))) > 0))
);

create index members_user_id_idx on public.members(user_id);
create index clients_workspace_id_idx on public.clients(workspace_id);
create index items_workspace_client_idx on public.items(workspace_id, client_id);
create index movements_workspace_created_idx on public.movements(workspace_id, created_at desc);
create index movements_item_created_idx on public.movements(workspace_id, item_id, created_at);

-- Fixed search path and security definer avoid recursive members RLS checks.
create or replace function public.is_workspace_member(target_workspace_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.members m
    where m.workspace_id = target_workspace_id and m.user_id = (select auth.uid())
  );
$$;
revoke all on function public.is_workspace_member(uuid) from public;
grant execute on function public.is_workspace_member(uuid) to authenticated;

create or replace function public.is_workspace_creator(target_workspace_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspaces w
    where w.id = target_workspace_id and w.created_by = (select auth.uid())
  );
$$;
revoke all on function public.is_workspace_creator(uuid) from public;
grant execute on function public.is_workspace_creator(uuid) to authenticated;

alter table public.workspaces enable row level security;
alter table public.members enable row level security;
alter table public.clients enable row level security;
alter table public.items enable row level security;
alter table public.movements enable row level security;

create policy "workspace members can read workspaces" on public.workspaces
  for select to authenticated using (public.is_workspace_member(id));
create policy "signed-in users can create workspaces" on public.workspaces
  for insert to authenticated with check (created_by = (select auth.uid()));
create policy "workspace owners can update workspaces" on public.workspaces
  for update to authenticated
  using (exists (select 1 from public.members m where m.workspace_id = id and m.user_id = (select auth.uid()) and m.role = 'owner'))
  with check (exists (select 1 from public.members m where m.workspace_id = id and m.user_id = (select auth.uid()) and m.role = 'owner'));

create policy "members can read workspace roster" on public.members
  for select to authenticated using (public.is_workspace_member(workspace_id));
create policy "users can create their initial owner membership" on public.members
  for insert to authenticated with check (
    user_id = (select auth.uid()) and role = 'owner'
    and public.is_workspace_creator(workspace_id)
    and not exists (select 1 from public.members m where m.workspace_id = workspace_id)
  );
create policy "owners can add workspace members" on public.members
  for insert to authenticated with check (role = 'staff' and exists (
    select 1 from public.members m where m.workspace_id = workspace_id and m.user_id = (select auth.uid()) and m.role = 'owner'
  ));
create policy "owners can change member roles" on public.members
  for update to authenticated
  using (exists (select 1 from public.members m where m.workspace_id = workspace_id and m.user_id = (select auth.uid()) and m.role = 'owner'))
  with check (exists (select 1 from public.members m where m.workspace_id = workspace_id and m.user_id = (select auth.uid()) and m.role = 'owner'));

create policy "workspace members can read clients" on public.clients for select to authenticated using (public.is_workspace_member(workspace_id));
create policy "workspace members can add clients" on public.clients for insert to authenticated with check (public.is_workspace_member(workspace_id));
create policy "workspace members can update clients" on public.clients for update to authenticated using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy "workspace members can delete clients" on public.clients for delete to authenticated using (public.is_workspace_member(workspace_id));
create policy "workspace members can read items" on public.items for select to authenticated using (public.is_workspace_member(workspace_id));
create policy "workspace members can add items" on public.items for insert to authenticated with check (public.is_workspace_member(workspace_id));
create policy "workspace members can update items" on public.items for update to authenticated using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy "workspace members can delete items" on public.items for delete to authenticated using (public.is_workspace_member(workspace_id));
create policy "workspace members can read movements" on public.movements for select to authenticated using (public.is_workspace_member(workspace_id));
create policy "workspace members can add own movements" on public.movements for insert to authenticated
  with check (public.is_workspace_member(workspace_id) and user_id = (select auth.uid()));

-- Lock the item row during the balance check so concurrent outs serialize.
create or replace function public.validate_movement_insert()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare current_on_hand numeric(14, 3);
begin
  perform 1 from public.items i where i.id = new.item_id and i.workspace_id = new.workspace_id for update;
  if not found then raise exception 'Item does not exist in this workspace' using errcode = '23503'; end if;
  if (select auth.uid()) is not null and new.user_id is distinct from (select auth.uid()) then
    raise exception 'Movement user_id must match the signed-in user' using errcode = '42501';
  end if;
  if new.type = 'out' then
    select coalesce(sum(case m.type when 'in' then m.qty when 'out' then -m.qty when 'adjust' then m.qty end), 0)
      into current_on_hand from public.movements m
     where m.workspace_id = new.workspace_id and m.item_id = new.item_id;
    if current_on_hand - new.qty < 0 then
      raise exception 'Insufficient stock: on hand %, requested %', current_on_hand, new.qty using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
create trigger movements_validate_before_insert before insert on public.movements
  for each row execute function public.validate_movement_insert();

create or replace function public.reject_movement_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Movements are append-only; add an adjustment to correct a mistake' using errcode = '55000';
end;
$$;
create trigger movements_reject_update before update on public.movements
  for each row execute function public.reject_movement_mutation();
create trigger movements_reject_delete before delete on public.movements
  for each row execute function public.reject_movement_mutation();

create view public.stock_levels with (security_invoker = true) as
select i.workspace_id, c.id as client_id, c.name as client_name, i.id as item_id,
       i.name as item_name, i.sku, i.unit, i.reorder_level,
       coalesce(sum(case m.type when 'in' then m.qty when 'out' then -m.qty when 'adjust' then m.qty end), 0)::numeric(14, 3) as on_hand
from public.items i
join public.clients c on c.id = i.client_id and c.workspace_id = i.workspace_id
left join public.movements m on m.item_id = i.id and m.workspace_id = i.workspace_id
group by i.workspace_id, c.id, c.name, i.id, i.name, i.sku, i.unit, i.reorder_level;

-- One row per item and UTC date on which it had activity.
create view public.daily_closing with (security_invoker = true) as
with movement_days as (
  select m.workspace_id, (m.created_at at time zone 'UTC')::date as movement_date, m.item_id,
         sum(case when m.type = 'in' then m.qty else 0 end)::numeric(14, 3) as qty_in,
         sum(case when m.type = 'out' then m.qty else 0 end)::numeric(14, 3) as qty_out,
         sum(case when m.type = 'adjust' then m.qty else 0 end)::numeric(14, 3) as qty_adjust
  from public.movements m
  group by m.workspace_id, (m.created_at at time zone 'UTC')::date, m.item_id
), opening_balances as (
  select d.workspace_id, d.movement_date, d.item_id,
         coalesce(sum(case m.type when 'in' then m.qty when 'out' then -m.qty when 'adjust' then m.qty end), 0)::numeric(14, 3) as opening
  from movement_days d
  left join public.movements m on m.workspace_id = d.workspace_id and m.item_id = d.item_id
    and (m.created_at at time zone 'UTC')::date < d.movement_date
  group by d.workspace_id, d.movement_date, d.item_id
)
select d.workspace_id, d.movement_date as date, c.id as client_id, c.name as client_name,
       i.id as item_id, i.name as item_name, i.unit, o.opening,
       d.qty_in as "in", d.qty_out as "out", d.qty_adjust as adjust,
       (o.opening + d.qty_in - d.qty_out + d.qty_adjust)::numeric(14, 3) as closing
from movement_days d
join opening_balances o using (workspace_id, movement_date, item_id)
join public.items i on i.id = d.item_id and i.workspace_id = d.workspace_id
join public.clients c on c.id = i.client_id and c.workspace_id = i.workspace_id;

grant select, insert, update, delete on public.workspaces, public.members, public.clients, public.items to authenticated;
grant select, insert on public.movements to authenticated;
grant select on public.stock_levels, public.daily_closing to authenticated;




