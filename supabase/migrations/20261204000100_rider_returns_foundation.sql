-- Preserve all existing movement rows while introducing the distinct return
-- movement and optional dispatch attribution needed by rider workflows.
alter table public.movements drop constraint if exists movements_type_check;
alter table public.movements add constraint movements_type_check
  check (type in ('in', 'out', 'return', 'adjust'));
alter table public.movements drop constraint if exists movements_check;
alter table public.movements add constraint movements_check
  check ((type in ('in', 'out', 'return') and qty > 0)
      or (type = 'adjust' and qty <> 0 and length(trim(coalesce(note, ''))) > 0));

-- Composite foreign keys below enforce that linked records belong to the
-- same workspace. Add the referenced unique keys to the existing movement
-- table and to dispatch runs.
alter table public.movements
  add constraint movements_workspace_id_id_key unique (workspace_id, id);

create table public.riders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (workspace_id, id)
);
create unique index riders_workspace_name_active_idx on public.riders(workspace_id, lower(name)) where active;

create table public.dispatch_runs (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  rider_id uuid not null,
  reference text,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, rider_id) references public.riders(workspace_id, id)
);

alter table public.movements
  add column rider_id uuid,
  add column run_id uuid,
  add column amount_naira numeric(14, 2);
alter table public.movements add constraint movements_rider_workspace_fk
  foreign key (workspace_id, rider_id) references public.riders(workspace_id, id);
alter table public.movements add constraint movements_run_workspace_fk
  foreign key (workspace_id, run_id) references public.dispatch_runs(workspace_id, id);
alter table public.movements add constraint movements_amount_nonnegative
  check (amount_naira is null or amount_naira >= 0);

create index riders_workspace_idx on public.riders(workspace_id, active, name);
create index movements_rider_created_idx on public.movements(workspace_id, rider_id, created_at desc);
create index movements_run_idx on public.movements(workspace_id, run_id);

-- New dispatch and return movements must identify a rider. Existing rows are
-- untouched because this check runs only before inserts.
create or replace function public.require_rider_for_dispatch_movement()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.type in ('out', 'return') and new.rider_id is null then
    raise exception 'A rider is required for Out and Return movements' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger movements_require_rider_before_insert
  before insert on public.movements
  for each row execute function public.require_rider_for_dispatch_movement();

alter table public.riders enable row level security;
alter table public.dispatch_runs enable row level security;
create policy "workspace members can read riders" on public.riders
  for select to authenticated using (public.is_workspace_member(workspace_id));
create policy "workspace members can add riders" on public.riders
  for insert to authenticated with check (public.is_workspace_member(workspace_id));
create policy "workspace members can update riders" on public.riders
  for update to authenticated using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));
create policy "workspace members can read dispatch runs" on public.dispatch_runs
  for select to authenticated using (public.is_workspace_member(workspace_id));
create policy "workspace members can add dispatch runs" on public.dispatch_runs
  for insert to authenticated with check (public.is_workspace_member(workspace_id));

grant select, insert, update on public.riders to authenticated;
grant select, insert on public.dispatch_runs to authenticated;

-- Rebuild the aggregate views so returns contribute positively and remain
-- visible as their own column. Existing movement history is retained as-is.
drop view if exists public.daily_closing;
drop view if exists public.stock_levels;

create view public.stock_levels with (security_invoker = true) as
select i.workspace_id, c.id as client_id, c.name as client_name, i.id as item_id,
       i.name as item_name, i.sku, i.unit, i.reorder_level,
       coalesce(sum(case m.type when 'in' then m.qty when 'out' then -m.qty when 'return' then m.qty when 'adjust' then m.qty end), 0)::numeric(14, 3) as on_hand
from public.items i
join public.clients c on c.id = i.client_id and c.workspace_id = i.workspace_id
left join public.movements m on m.item_id = i.id and m.workspace_id = i.workspace_id
group by i.workspace_id, c.id, c.name, i.id, i.name, i.sku, i.unit, i.reorder_level;

create view public.daily_closing with (security_invoker = true) as
with movement_days as (
  select m.workspace_id, (m.created_at at time zone 'UTC')::date as movement_date, m.item_id,
         sum(case when m.type = 'in' then m.qty else 0 end)::numeric(14, 3) as qty_in,
         sum(case when m.type = 'out' then m.qty else 0 end)::numeric(14, 3) as qty_out,
         sum(case when m.type = 'return' then m.qty else 0 end)::numeric(14, 3) as qty_returned,
         sum(case when m.type = 'adjust' then m.qty else 0 end)::numeric(14, 3) as qty_adjust
  from public.movements m
  group by m.workspace_id, (m.created_at at time zone 'UTC')::date, m.item_id
), opening_balances as (
  select d.workspace_id, d.movement_date, d.item_id,
         coalesce(sum(case m.type when 'in' then m.qty when 'out' then -m.qty when 'return' then m.qty when 'adjust' then m.qty end), 0)::numeric(14, 3) as opening
  from movement_days d
  left join public.movements m on m.workspace_id = d.workspace_id and m.item_id = d.item_id
    and (m.created_at at time zone 'UTC')::date < d.movement_date
  group by d.workspace_id, d.movement_date, d.item_id
)
select d.workspace_id, d.movement_date as date, c.id as client_id, c.name as client_name,
       i.id as item_id, i.name as item_name, i.unit, o.opening,
       d.qty_in as "in", d.qty_out as "out", d.qty_returned as returned, d.qty_adjust as adjust,
       (o.opening + d.qty_in - d.qty_out + d.qty_returned + d.qty_adjust)::numeric(14, 3) as closing
from movement_days d
join opening_balances o using (workspace_id, movement_date, item_id)
join public.items i on i.id = d.item_id and i.workspace_id = d.workspace_id
join public.clients c on c.id = i.client_id and c.workspace_id = i.workspace_id;
grant select on public.stock_levels, public.daily_closing to authenticated;
