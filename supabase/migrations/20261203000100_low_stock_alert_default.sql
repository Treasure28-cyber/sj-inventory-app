-- New products start with a practical, editable low-stock alert level.
alter table public.items
  alter column reorder_level set default 5;

-- Existing products had no way to set this value in the UI and inherited zero.
update public.items
set reorder_level = 5
where reorder_level = 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'items_reorder_level_whole_number'
      and conrelid = 'public.items'::regclass
  ) then
    alter table public.items
      add constraint items_reorder_level_whole_number
      check (reorder_level = trunc(reorder_level)) not valid;
  end if;
end $$;
