-- Canonical read model for line balances, matching the trigger formulas.
create or replace view public.dispatch_line_balances
with (security_invoker = true) as
select l.workspace_id, l.id as dispatch_line_id, m.id as movement_id,
  m.rider_id, m.item_id, m.destination,
  coalesce(m.device_time, m.created_at) as sent_at,
  m.qty as out_qty,
  coalesce(ret.returned, 0)::numeric as returned,
  coalesce(del.delivered, 0)::numeric as delivered,
  coalesce(can.cancelled, 0)::numeric as cancelled,
  greatest(0, m.qty - coalesce(ret.returned, 0) - coalesce(del.delivered, 0) - coalesce(can.cancelled, 0))::numeric as remaining
from public.dispatch_run_lines l
join public.movements m on m.workspace_id = l.workspace_id and m.id = l.movement_id and m.type = 'out'
left join lateral (
  select coalesce(sum(r.qty), 0) + coalesce((
    select sum(a.qty) from public.movements a
    where a.workspace_id = m.workspace_id and a.type = 'adjust' and a.qty < 0
      and a.corrects_movement_id in (select rr.id from public.movements rr
        where rr.workspace_id = m.workspace_id and rr.type = 'return' and rr.source_movement_id = m.id)
  ), 0) as returned
  from public.movements r where r.workspace_id = m.workspace_id and r.type = 'return' and r.source_movement_id = m.id
) ret on true
left join lateral (
  select coalesce(sum(e.qty_delta), 0) as delivered from public.dispatch_delivery_events e
  where e.workspace_id = l.workspace_id and e.dispatch_line_id = l.id
) del on true
left join lateral (
  select coalesce(sum(a.qty), 0) as cancelled from public.movements a
  where a.workspace_id = m.workspace_id and a.type = 'adjust' and a.qty > 0
    and (a.corrects_movement_id = m.id or right(a.note, length(pg_catalog.chr(10) || '[correction:' || m.id::text || ']')) = pg_catalog.chr(10) || '[correction:' || m.id::text || ']')
) can on true;
grant select on public.dispatch_line_balances to authenticated;
revoke update on public.dispatch_line_balances from public, anon, authenticated, service_role;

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

  -- Exact duplicate IDs with identical business fields are a successful retry.
  if p_return_qty > 0 and p_delivered_delta = 0 and p_corrects_event_id is null and p_reason is null
     and exists (select 1 from public.movements m where m.workspace_id = p_workspace_id and m.id = p_return_movement_id
       and m.type = 'return' and m.qty = p_return_qty and m.source_movement_id = source.id
       and m.item_id = source.item_id and m.rider_id is not distinct from source.rider_id)
     and exists (select 1 from public.dispatch_delivery_events e where e.workspace_id = p_workspace_id
       and e.id = p_delivery_event_id and e.dispatch_line_id = p_dispatch_line_id and e.qty_delta = 0
       and e.event_type = 'close' and e.corrects_event_id is null and e.reason is null) then
    return;
  end if;
  if p_return_qty > 0 and exists (select 1 from public.movements m where m.workspace_id = p_workspace_id and m.id = p_return_movement_id)
     and not exists (select 1 from public.movements m where m.workspace_id = p_workspace_id and m.id = p_return_movement_id
       and m.type = 'return' and m.qty = p_return_qty and m.source_movement_id = source.id
       and m.item_id = source.item_id and m.rider_id is not distinct from source.rider_id) then
    raise exception 'Return movement ID already exists with different data' using errcode = '23505';
  end if;
  if p_delivered_delta > 0 and exists (select 1 from public.dispatch_delivery_events e where e.workspace_id = p_workspace_id and e.id = p_delivery_event_id)
     and not exists (select 1 from public.dispatch_delivery_events e where e.workspace_id = p_workspace_id
       and e.id = p_delivery_event_id and e.dispatch_line_id = p_dispatch_line_id and e.qty_delta = p_delivered_delta
       and e.corrects_event_id is not distinct from p_corrects_event_id
       and e.event_type = case when p_corrects_event_id is null then 'delivery' else 'correction' end
       and e.reason is not distinct from nullif(trim(p_reason), '')) then
    raise exception 'Delivery event ID already exists with different data' using errcode = '23505';
  end if;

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

