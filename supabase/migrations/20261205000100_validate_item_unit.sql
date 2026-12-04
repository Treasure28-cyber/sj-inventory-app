-- Add the unit-label rule for new and edited items without rewriting existing rows.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'items_unit_label_valid'
      and conrelid = 'public.items'::regclass
  ) then
    alter table public.items
      add constraint items_unit_label_valid
      check (
        length(btrim(unit)) between 1 and 40
        and unit !~ '[[:digit:]]'
      ) not valid;
  end if;
end $$;
