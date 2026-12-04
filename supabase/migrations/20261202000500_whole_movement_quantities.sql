-- Inventory quantities represent countable physical goods, so reject future fractions.
-- NOT VALID preserves existing rows if any test data already contains fractions.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'movements_qty_whole_number'
      and conrelid = 'public.movements'::regclass
  ) then
    alter table public.movements
      add constraint movements_qty_whole_number
      check (qty = trunc(qty)) not valid;
  end if;
end $$;
