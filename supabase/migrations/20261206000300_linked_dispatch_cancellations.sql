-- Link corrections to their source and support append-only cancellation when
-- dispatched goods never left. Authenticated keeps INSERT-only access.
alter table public.movements
  add column corrects_movement_id uuid,
  add column cancels_dispatch boolean not null default false;

alter table public.movements
  add constraint movements_corrects_same_workspace_fk
    foreign key (workspace_id, corrects_movement_id)
    references public.movements(workspace_id, id),
  add constraint movements_cancellation_shape_check
    check (not cancels_dispatch or (type = 'adjust' and qty > 0 and corrects_movement_id is not null));

-- Supabase may grant table privileges broadly by default. These ledgers stay
-- insert-only for API roles; row-level policies are not a substitute for it.
revoke update on public.movements, public.dispatch_runs, public.dispatch_run_lines
  from public, anon, authenticated, service_role;

create index movements_corrects_movement_idx
  on public.movements (workspace_id, corrects_movement_id)
  where corrects_movement_id is not null;

create or replace view public.movement_entry_times
with (security_invoker = true)
as
select
  m.id,
  m.workspace_id,
  m.item_id,
  m.user_id,
  m.type,
  m.qty,
  m.reference,
  m.destination,
  m.note,
  m.created_at,
  m.device_time,
  m.rider_id,
  m.run_id,
  m.amount_naira,
  m.source_movement_id,
  coalesce(m.device_time, m.created_at) as entry_time,
  m.corrects_movement_id,
  m.cancels_dispatch
from public.movements m;

-- Return and cancellation inserts share one advisory lock per source Out.
-- This keeps their combined total within the source quantity without row locks.
create or replace function public.validate_rider_return()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  taken public.movements%rowtype;
  returned numeric(14, 3);
  cancelled numeric(14, 3);
begin
  if new.type <> 'return' then return new; end if;
  if new.source_movement_id is null then
    raise exception 'A Return must identify the Out movement it belongs to' using errcode = '23514';
  end if;

  if exists (
    select 1 from public.movements m
     where m.id = new.id and m.workspace_id = new.workspace_id
       and m.item_id = new.item_id and m.user_id = new.user_id
       and m.type = new.type and m.qty = new.qty and m.rider_id = new.rider_id
       and m.source_movement_id = new.source_movement_id
  ) then return new; end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.workspace_id::text || ':' || new.source_movement_id::text, 0)
  );
  select * into taken from public.movements m
   where m.workspace_id = new.workspace_id and m.id = new.source_movement_id;
  if not found or taken.type <> 'out' or taken.item_id <> new.item_id
     or taken.rider_id is distinct from new.rider_id then
    raise exception 'Return must match an Out movement for this rider and item' using errcode = '23514';
  end if;
  select coalesce(sum(m.qty), 0) into returned from public.movements m
   where m.workspace_id = new.workspace_id and m.source_movement_id = taken.id and m.type = 'return';
  select coalesce(sum(m.qty), 0) into cancelled from public.movements m
   where m.workspace_id = new.workspace_id and m.corrects_movement_id = taken.id
     and m.type = 'adjust' and m.qty > 0;
  select cancelled + coalesce(sum(m.qty), 0) into cancelled from public.movements m
   where m.workspace_id = new.workspace_id and m.type = 'adjust' and m.qty > 0
     and right(m.note, length(pg_catalog.chr(10) || '[correction:' || taken.id::text || ']'))
       = pg_catalog.chr(10) || '[correction:' || taken.id::text || ']'
     and m.corrects_movement_id is null;
  if returned + cancelled + new.qty > taken.qty then
    raise exception 'Return quantity exceeds what this rider has remaining (%)', taken.qty - returned - cancelled using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace function public.validate_dispatch_cancellation()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  taken public.movements%rowtype;
  returned numeric(14, 3);
  cancelled numeric(14, 3);
begin
  if not new.cancels_dispatch and not (new.type = 'adjust' and new.qty > 0 and new.corrects_movement_id is not null) then
    return new;
  end if;
  if exists (
    select 1 from public.movements m
     where m.id = new.id and m.workspace_id = new.workspace_id
       and m.item_id = new.item_id and m.user_id = new.user_id
       and m.type = new.type and m.qty = new.qty
       and m.corrects_movement_id = new.corrects_movement_id
       and m.cancels_dispatch = new.cancels_dispatch
  ) then return new; end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.workspace_id::text || ':' || new.corrects_movement_id::text, 0)
  );
  select * into taken from public.movements m
   where m.workspace_id = new.workspace_id and m.id = new.corrects_movement_id;
  if not found then
    if new.cancels_dispatch then raise exception 'Goods never left must identify an existing Out' using errcode = '23514'; end if;
    return new;
  end if;
  if taken.type <> 'out' or taken.rider_id is null then
    if new.cancels_dispatch then raise exception 'Goods never left must match a rider Out' using errcode = '23514'; end if;
    return new;
  end if;
  if taken.item_id <> new.item_id or taken.rider_id is distinct from new.rider_id then
    raise exception 'A Goods never left correction must match an Out for its original rider and item' using errcode = '23514';
  end if;
  if new.cancels_dispatch and (taken.run_id is null or not exists (
    select 1 from public.dispatch_run_lines line
     where line.workspace_id = taken.workspace_id
       and line.run_id = taken.run_id
       and line.movement_id = taken.id
  )) then
    raise exception 'A Goods never left correction must link to its source dispatch line' using errcode = '23514';
  end if;
  select coalesce(sum(m.qty), 0) into returned from public.movements m
   where m.workspace_id = new.workspace_id and m.source_movement_id = taken.id and m.type = 'return';
  select coalesce(sum(m.qty), 0) into cancelled from public.movements m
   where m.workspace_id = new.workspace_id and m.corrects_movement_id = taken.id
     and m.type = 'adjust' and m.qty > 0;
  select cancelled + coalesce(sum(m.qty), 0) into cancelled from public.movements m
   where m.workspace_id = new.workspace_id and m.type = 'adjust' and m.qty > 0
     and right(m.note, length(pg_catalog.chr(10) || '[correction:' || taken.id::text || ']'))
       = pg_catalog.chr(10) || '[correction:' || taken.id::text || ']'
     and m.corrects_movement_id is null;
  if returned + cancelled + new.qty > taken.qty then
    raise exception 'Cancellation quantity exceeds what remains with this rider (%)', taken.qty - returned - cancelled using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger movements_validate_cancellation_before_insert
  before insert on public.movements
  for each row execute function public.validate_dispatch_cancellation();
