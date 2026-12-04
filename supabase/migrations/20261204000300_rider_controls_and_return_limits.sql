-- Enable permanent removal only for riders with no movement history. Riders
-- with history are deactivated in the app and remain referenced by old rows.
create policy "members can delete riders without movements" on public.riders
  for delete to authenticated using (
    public.is_workspace_member(workspace_id)
    and not exists (
      select 1 from public.movements m
      where m.workspace_id = riders.workspace_id and m.rider_id = riders.id
    )
    and not exists (
      select 1 from public.dispatch_runs r
      where r.workspace_id = riders.workspace_id and r.rider_id = riders.id
    )
  );
grant delete on public.riders to authenticated;

-- Returns link directly to the immutable Out movement they settle against.
alter table public.movements add column source_movement_id uuid;
alter table public.movements add constraint movements_source_workspace_fk
  foreign key (workspace_id, source_movement_id) references public.movements(workspace_id, id);
alter table public.movements add constraint movements_return_requires_source
  check (type <> 'return' or source_movement_id is not null) not valid;
-- Leave it NOT VALID so older return rows can remain as recorded; PostgreSQL
-- still enforces this condition for all new inserts after this migration.

create index movements_source_idx on public.movements(workspace_id, source_movement_id);

create or replace function public.validate_rider_return()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  taken public.movements%rowtype;
  returned numeric(14, 3);
begin
  if new.type <> 'return' then return new; end if;
  if new.source_movement_id is null then
    raise exception 'A Return must identify the Out movement it belongs to' using errcode = '23514';
  end if;
  select * into taken from public.movements m
   where m.workspace_id = new.workspace_id and m.id = new.source_movement_id
   for update;
  if not found or taken.type <> 'out' or taken.item_id <> new.item_id or taken.rider_id <> new.rider_id then
    raise exception 'Return must match an Out movement for this rider and item' using errcode = '23514';
  end if;
  select coalesce(sum(m.qty), 0) into returned from public.movements m
   where m.workspace_id = new.workspace_id and m.source_movement_id = new.source_movement_id and m.type = 'return';
  if returned + new.qty > taken.qty then
    raise exception 'Return quantity exceeds what this rider took (remaining %)', taken.qty - returned using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger movements_validate_return_before_insert
  before insert on public.movements
  for each row execute function public.validate_rider_return();
