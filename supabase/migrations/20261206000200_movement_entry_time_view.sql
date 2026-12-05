-- Expose one consistent event timestamp for activity lists and index its
-- workspace-scoped newest-first query. The view remains subject to movement RLS.
create index movements_workspace_entry_time_idx
  on public.movements (workspace_id, (coalesce(device_time, created_at)) desc);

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
  coalesce(m.device_time, m.created_at) as entry_time
from public.movements m;

revoke all on public.movement_entry_times from public, anon;
grant select on public.movement_entry_times to authenticated;
