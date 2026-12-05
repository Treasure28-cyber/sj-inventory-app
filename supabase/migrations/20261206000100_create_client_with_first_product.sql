-- Create a client and its first product as one transaction. If either insert
-- fails (including an RLS or uniqueness check), PostgreSQL rolls both back.
create or replace function public.create_client_with_first_product(
  p_workspace_id uuid,
  p_client_name text,
  p_client_contact text,
  p_product_name text,
  p_product_sku text,
  p_product_unit text,
  p_reorder_level numeric
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_client public.clients;
  v_item public.items;
begin
  if not public.is_workspace_member(p_workspace_id) then
    raise exception 'You are not a member of this business' using errcode = '42501';
  end if;

  insert into public.clients (workspace_id, name, contact)
  values (p_workspace_id, p_client_name, nullif(trim(p_client_contact), ''))
  returning * into v_client;

  insert into public.items (workspace_id, client_id, name, sku, unit, reorder_level)
  values (
    p_workspace_id,
    v_client.id,
    p_product_name,
    nullif(trim(p_product_sku), ''),
    p_product_unit,
    p_reorder_level
  )
  returning * into v_item;

  return jsonb_build_object('client', to_jsonb(v_client), 'item', to_jsonb(v_item));
end;
$$;

revoke all on function public.create_client_with_first_product(uuid, text, text, text, text, text, numeric) from public, anon;
grant execute on function public.create_client_with_first_product(uuid, text, text, text, text, text, numeric) to authenticated;
