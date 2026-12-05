-- Return validation must serialize competing returns without locking a row
-- in movements, because authenticated intentionally has INSERT but no UPDATE.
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

  -- A queued request can be retried after the database committed but before
  -- the client received confirmation. Let the primary key reject the duplicate
  -- after this trigger; do not count the already-recorded Return twice.
  if exists (
    select 1 from public.movements m
     where m.id = new.id
       and m.workspace_id = new.workspace_id
       and m.item_id = new.item_id
       and m.user_id = new.user_id
       and m.type = new.type
       and m.qty = new.qty
       and m.rider_id = new.rider_id
       and m.source_movement_id = new.source_movement_id
  ) then
    return new;
  end if;

  -- Serialize returns for this Out without SELECT FOR UPDATE on movements.
  -- Hash collisions only serialize unrelated Out rows; they do not affect correctness.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.workspace_id::text || ':' || new.source_movement_id::text, 0)
  );

  select * into taken from public.movements m
   where m.workspace_id = new.workspace_id and m.id = new.source_movement_id;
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
