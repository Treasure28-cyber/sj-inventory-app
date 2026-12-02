-- Retried UUID inserts can encounter stock changes after their first successful write.
-- Skip stock validation only when that exact movement already exists in the same workspace.
create or replace function public.validate_movement_insert()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare current_on_hand numeric(14, 3);
begin
  if exists (
    select 1 from public.movements m
    where m.id = new.id and m.workspace_id = new.workspace_id
      and m.item_id = new.item_id and m.user_id = new.user_id
      and m.type = new.type and m.qty = new.qty
  ) then
    return new;
  end if;

  perform 1 from public.items i
   where i.id = new.item_id and i.workspace_id = new.workspace_id
   for update;
  if not found then
    raise exception 'Item does not exist in this workspace' using errcode = '23503';
  end if;
  if (select auth.uid()) is not null and new.user_id is distinct from (select auth.uid()) then
    raise exception 'Movement user_id must match the signed-in user' using errcode = '42501';
  end if;
  if new.type = 'out' then
    select coalesce(sum(case m.type when 'in' then m.qty when 'out' then -m.qty when 'adjust' then m.qty end), 0)
      into current_on_hand
      from public.movements m
     where m.workspace_id = new.workspace_id and m.item_id = new.item_id;
    if current_on_hand - new.qty < 0 then
      raise exception 'Insufficient stock: on hand %, requested %', current_on_hand, new.qty
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
