-- Append-only delivery confirmations for dispatch lines. Returns remain
-- ordinary stock movements; delivery confirmations do not change stock.
create table public.dispatch_delivery_events (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  dispatch_line_id uuid not null references public.dispatch_run_lines(id),
  qty_delta integer not null,
  event_type text not null check (event_type in ('close', 'delivery', 'correction')),
  corrects_event_id uuid,
  reason text,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  device_time timestamptz,
  unique (workspace_id, id),
  foreign key (workspace_id, corrects_event_id)
    references public.dispatch_delivery_events(workspace_id, id),
  check (
    (event_type = 'close' and qty_delta = 0 and corrects_event_id is null and reason is null)
    or (event_type = 'delivery' and qty_delta > 0 and corrects_event_id is null)
    or (event_type = 'correction' and length(trim(coalesce(reason, ''))) > 0)
  )
);
create index dispatch_delivery_events_line_idx
  on public.dispatch_delivery_events(workspace_id, dispatch_line_id, created_at);
alter table public.dispatch_delivery_events enable row level security;
create policy "workspace members can read delivery events" on public.dispatch_delivery_events
  for select to authenticated using (public.is_workspace_member(workspace_id));
create policy "workspace members can add delivery events" on public.dispatch_delivery_events
  for insert to authenticated with check (public.is_workspace_member(workspace_id) and created_by = (select auth.uid()));
grant select, insert on public.dispatch_delivery_events to authenticated;
revoke update, delete on public.dispatch_delivery_events from public, anon, authenticated, service_role;

create or replace function public.validate_dispatch_delivery_event()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  source public.movements%rowtype;
  line public.dispatch_run_lines%rowtype;
  delivered numeric;
  returned numeric;
  cancelled numeric;
begin
  select * into line from public.dispatch_run_lines l
   where l.workspace_id = new.workspace_id and l.id = new.dispatch_line_id;
  if not found then raise exception 'Delivery must link to an existing dispatch line' using errcode = '23514'; end if;
  select * into source from public.movements m
   where m.workspace_id = line.workspace_id and m.id = line.movement_id;
  if not found or source.type <> 'out' or source.run_id <> line.run_id then
    raise exception 'Delivery line must identify its original Out movement' using errcode = '23514';
  end if;
  if new.qty_delta < 0 and (new.corrects_event_id is null or length(trim(coalesce(new.reason, ''))) = 0) then
    raise exception 'A delivery correction needs a linked event and reason' using errcode = '23514';
  end if;
  if new.corrects_event_id is not null and not exists (
    select 1 from public.dispatch_delivery_events prior
     where prior.workspace_id = new.workspace_id and prior.id = new.corrects_event_id
       and prior.dispatch_line_id = new.dispatch_line_id
  ) then raise exception 'Correction must refer to a delivery event on the same line' using errcode = '23514'; end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.workspace_id::text || ':' || source.id::text, 0)
  );
  select coalesce(sum(e.qty_delta), 0) into delivered
    from public.dispatch_delivery_events e
   where e.workspace_id = new.workspace_id and e.dispatch_line_id = new.dispatch_line_id;
  if delivered + new.qty_delta < 0 then
    raise exception 'Delivery correction cannot reduce delivered quantity below zero' using errcode = '23514';
  end if;
  select coalesce(sum(m.qty), 0) + coalesce((
    select sum(c.qty) from public.movements c
     where c.workspace_id = source.workspace_id and c.type = 'adjust' and c.qty < 0
       and c.corrects_movement_id in (
         select r.id from public.movements r where r.workspace_id = source.workspace_id
           and r.type = 'return' and r.source_movement_id = source.id
       )
  ), 0) into returned
    from public.movements m
   where m.workspace_id = source.workspace_id and m.source_movement_id = source.id and m.type = 'return';
  select coalesce(sum(m.qty), 0) into cancelled from public.movements m
   where m.workspace_id = source.workspace_id and m.type = 'adjust' and m.qty > 0
     and (m.corrects_movement_id = source.id or right(m.note, length(pg_catalog.chr(10) || '[correction:' || source.id::text || ']')) = pg_catalog.chr(10) || '[correction:' || source.id::text || ']');
  if delivered + new.qty_delta + returned + cancelled > source.qty then
    raise exception 'Delivery exceeds what remains after returns and cancellations (%)', source.qty - delivered - returned - cancelled using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger dispatch_delivery_event_validate_before_insert
  before insert on public.dispatch_delivery_events
  for each row execute function public.validate_dispatch_delivery_event();

-- A single RPC creates the Return movement and delivery event atomically.
-- UUIDs and device time are supplied by the client and retained for retries.
create or replace function public.record_dispatch_settlement(
  p_workspace_id uuid,
  p_dispatch_line_id uuid,
  p_return_qty integer,
  p_delivered_delta integer,
  p_return_movement_id uuid,
  p_delivery_event_id uuid,
  p_device_time timestamptz,
  p_corrects_event_id uuid default null,
  p_reason text default null
)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  line public.dispatch_run_lines%rowtype;
  source public.movements%rowtype;
  prior_return public.movements%rowtype;
  return_reversed numeric;
begin
  if (select auth.uid()) is null or not public.is_workspace_member(p_workspace_id) then
    raise exception 'Workspace membership is required' using errcode = '42501';
  end if;
  if p_delivered_delta is null or p_delivered_delta = 0 and p_return_qty = 0 then
    raise exception 'Enter a return or delivery quantity' using errcode = '23514';
  end if;
  if p_return_qty < 0 and length(trim(coalesce(p_reason, ''))) = 0 then
    raise exception 'A Return correction needs a reason' using errcode = '23514';
  end if;
  if p_corrects_event_id is not null and length(trim(coalesce(p_reason, ''))) = 0 then
    raise exception 'A settlement correction needs a reason' using errcode = '23514';
  end if;
  select * into line from public.dispatch_run_lines l
   where l.workspace_id = p_workspace_id and l.id = p_dispatch_line_id;
  if not found then raise exception 'Dispatch line not found' using errcode = '23514'; end if;
  select * into source from public.movements m
   where m.workspace_id = p_workspace_id and m.id = line.movement_id;
  if not found or source.type <> 'out' then raise exception 'Dispatch line has no source Out' using errcode = '23514'; end if;

  -- A negative delivery correction frees quantity before a linked Return is
  -- checked against the remaining balance.
  if p_delivered_delta <= 0 then
    if exists (select 1 from public.dispatch_delivery_events e where e.workspace_id = p_workspace_id and e.id = p_delivery_event_id) then
      if not exists (select 1 from public.dispatch_delivery_events e where e.workspace_id = p_workspace_id
          and e.id = p_delivery_event_id and e.dispatch_line_id = p_dispatch_line_id
          and e.qty_delta = p_delivered_delta and e.corrects_event_id is not distinct from p_corrects_event_id
          and e.event_type = case when p_reason is null then 'close' else 'correction' end
          and e.reason is not distinct from nullif(trim(p_reason), '')) then
        raise exception 'Delivery correction ID already exists with different data' using errcode = '23505';
      end if;
    else
      insert into public.dispatch_delivery_events (id, workspace_id, dispatch_line_id, qty_delta, event_type, corrects_event_id, reason, device_time)
      values (p_delivery_event_id, p_workspace_id, p_dispatch_line_id, p_delivered_delta,
        case when p_reason is null then 'close' else 'correction' end, p_corrects_event_id, nullif(trim(p_reason), ''), p_device_time);
    end if;
  end if;

  if p_return_qty > 0 and not exists (
    select 1 from public.movements m where m.id = p_return_movement_id and m.workspace_id = p_workspace_id
      and m.type = 'return' and m.qty = p_return_qty and m.source_movement_id = source.id
      and m.item_id = source.item_id and m.rider_id = source.rider_id
  ) then
    insert into public.movements (
      id, workspace_id, item_id, user_id, type, qty, rider_id, run_id,
      source_movement_id, note, created_at, device_time
    ) values (
      p_return_movement_id, p_workspace_id, source.item_id, (select auth.uid()), 'return', p_return_qty,
      source.rider_id, source.run_id, source.id,
      case when nullif(trim(p_reason), '') is null then null else 'Settlement correction: ' || trim(p_reason) end,
      coalesce(p_device_time, now()), p_device_time
    );
  elsif p_return_qty < 0 then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_workspace_id::text || ':' || source.id::text, 0));
    select r.* into prior_return from public.movements r where r.workspace_id = p_workspace_id
      and r.type = 'return' and r.source_movement_id = source.id
      order by coalesce(r.device_time, r.created_at) desc limit 1;
    if not found then raise exception 'No Return exists to correct' using errcode = '23514'; end if;
    select coalesce(-sum(c.qty), 0) into return_reversed from public.movements c
      where c.workspace_id = p_workspace_id and c.type = 'adjust' and c.qty < 0
        and c.corrects_movement_id = prior_return.id;
    if -p_return_qty > prior_return.qty - return_reversed then
      raise exception 'Return correction exceeds the selected Return quantity (%)', prior_return.qty - return_reversed using errcode = '23514';
    end if;
    if not exists (select 1 from public.movements m where m.id = p_return_movement_id
        and m.workspace_id = p_workspace_id and m.type = 'adjust' and m.qty = p_return_qty
        and m.corrects_movement_id = prior_return.id) then
      insert into public.movements (id, workspace_id, item_id, user_id, type, qty, rider_id, run_id, corrects_movement_id, note, created_at, device_time)
      values (p_return_movement_id, p_workspace_id, source.item_id, (select auth.uid()), 'adjust', p_return_qty,
        source.rider_id, source.run_id, prior_return.id, 'Settlement correction: ' || trim(p_reason),
        coalesce(p_device_time, now()), p_device_time);
    end if;
  end if;

  if p_delivered_delta > 0 then
    if exists (select 1 from public.dispatch_delivery_events e where e.workspace_id = p_workspace_id and e.id = p_delivery_event_id) then
      if not exists (select 1 from public.dispatch_delivery_events e where e.workspace_id = p_workspace_id
          and e.id = p_delivery_event_id and e.dispatch_line_id = p_dispatch_line_id
          and e.qty_delta = p_delivered_delta and e.corrects_event_id is not distinct from p_corrects_event_id
          and e.event_type = case when p_corrects_event_id is null then 'delivery' else 'correction' end
          and e.reason is not distinct from nullif(trim(p_reason), '')) then
        raise exception 'Delivery event ID already exists with different data' using errcode = '23505';
      end if;
    else
      insert into public.dispatch_delivery_events (id, workspace_id, dispatch_line_id, qty_delta, event_type, corrects_event_id, reason, device_time)
      values (p_delivery_event_id, p_workspace_id, p_dispatch_line_id, p_delivered_delta,
        case when p_corrects_event_id is null then 'delivery' else 'correction' end, p_corrects_event_id, nullif(trim(p_reason), ''), p_device_time);
    end if;
  end if;
end;
$$;
revoke all on function public.record_dispatch_settlement(uuid, uuid, integer, integer, uuid, uuid, timestamptz, uuid, text) from public, anon;
grant execute on function public.record_dispatch_settlement(uuid, uuid, integer, integer, uuid, uuid, timestamptz, uuid, text) to authenticated;

-- Keep Return inserts within the line's remaining balance after delivery events.
create or replace function public.validate_rider_return()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  taken public.movements%rowtype;
  returned numeric;
  cancelled numeric;
  delivered numeric;
begin
  if new.type <> 'return' then return new; end if;
  if new.source_movement_id is null then raise exception 'A Return must identify the Out movement it belongs to' using errcode = '23514'; end if;
  if exists (select 1 from public.movements m where m.id = new.id and m.workspace_id = new.workspace_id
      and m.item_id = new.item_id and m.user_id = new.user_id and m.type = new.type and m.qty = new.qty
      and m.rider_id = new.rider_id and m.source_movement_id = new.source_movement_id) then return new; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.workspace_id::text || ':' || new.source_movement_id::text, 0));
  select * into taken from public.movements m where m.workspace_id = new.workspace_id and m.id = new.source_movement_id;
  if not found or taken.type <> 'out' or taken.item_id <> new.item_id or taken.rider_id is distinct from new.rider_id then
    raise exception 'Return must match an Out movement for this rider and item' using errcode = '23514';
  end if;
  select coalesce(sum(m.qty), 0) + coalesce((select sum(c.qty) from public.movements c
    where c.workspace_id = taken.workspace_id and c.type = 'adjust' and c.qty < 0
      and c.corrects_movement_id in (select r.id from public.movements r where r.workspace_id = taken.workspace_id
        and r.type = 'return' and r.source_movement_id = taken.id)), 0) into returned
    from public.movements m where m.workspace_id = taken.workspace_id and m.source_movement_id = taken.id and m.type = 'return';
  select coalesce(sum(m.qty), 0) into cancelled from public.movements m where m.workspace_id = taken.workspace_id
    and m.type = 'adjust' and m.qty > 0 and (m.corrects_movement_id = taken.id
      or right(m.note, length(pg_catalog.chr(10) || '[correction:' || taken.id::text || ']')) = pg_catalog.chr(10) || '[correction:' || taken.id::text || ']');
  select coalesce(sum(e.qty_delta), 0) into delivered from public.dispatch_delivery_events e
    join public.dispatch_run_lines l on l.id = e.dispatch_line_id and l.workspace_id = e.workspace_id
    where l.workspace_id = taken.workspace_id and l.movement_id = taken.id;
  if returned + cancelled + delivered + new.qty > taken.qty then
    raise exception 'Return quantity exceeds what remains after delivery and cancellation (%)', taken.qty - returned - cancelled - delivered using errcode = '23514';
  end if;
  return new;
end;
$$;

-- Negative adjustments that reverse a Return stay append-only and cannot
-- reverse more than that Return actually added to stock.
create or replace function public.validate_return_reversal()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  prior_return public.movements%rowtype;
  source_out public.movements%rowtype;
  reversed numeric;
begin
  if new.type <> 'adjust' or new.qty >= 0 or new.corrects_movement_id is null then return new; end if;
  select * into prior_return from public.movements m
   where m.workspace_id = new.workspace_id and m.id = new.corrects_movement_id;
  if not found or prior_return.type <> 'return' then return new; end if;
  select * into source_out from public.movements m
   where m.workspace_id = prior_return.workspace_id and m.id = prior_return.source_movement_id;
  if not found or new.item_id <> prior_return.item_id or new.rider_id is distinct from prior_return.rider_id then
    raise exception 'Return correction must match the original Return line' using errcode = '23514';
  end if;
  if length(trim(coalesce(new.note, ''))) = 0 then raise exception 'A Return correction needs a reason' using errcode = '23514'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.workspace_id::text || ':' || source_out.id::text, 0));
  select coalesce(-sum(m.qty), 0) into reversed from public.movements m
   where m.workspace_id = new.workspace_id and m.type = 'adjust' and m.qty < 0
     and m.corrects_movement_id = prior_return.id;
  if -new.qty > prior_return.qty - reversed then
    raise exception 'Return correction exceeds the quantity on the original Return (%)', prior_return.qty - reversed using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger movements_validate_return_reversal_before_insert
  before insert on public.movements
  for each row execute function public.validate_return_reversal();

create or replace view public.dispatch_delivery_entry_times
with (security_invoker = true) as
select e.id, e.workspace_id, e.dispatch_line_id, l.run_id, m.item_id, m.rider_id,
  e.qty_delta, e.event_type, e.corrects_event_id, e.reason, e.created_at, e.device_time,
  m.id as source_movement_id,
  coalesce(e.device_time, e.created_at) as entry_time
from public.dispatch_delivery_events e
join public.dispatch_run_lines l on l.workspace_id = e.workspace_id and l.id = e.dispatch_line_id
join public.movements m on m.workspace_id = l.workspace_id and m.id = l.movement_id;
grant select on public.dispatch_delivery_entry_times to authenticated;
