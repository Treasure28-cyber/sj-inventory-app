-- Validate all existing item rows after legacy digit-containing unit labels
-- have been corrected. Run only after the data cleanup and the NOT VALID
-- constraint migration (20261205000100_validate_item_unit.sql) are applied.
alter table public.items
  validate constraint items_unit_label_valid;
