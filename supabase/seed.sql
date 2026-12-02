-- Development seed; run after creating a Supabase Auth user.
do $$
declare
  seed_user_id uuid;
  seed_workspace_id uuid;
  northstar_id uuid;
  greenfield_id uuid;
  cartons_id uuid;
  beverage_id uuid;
  rice_id uuid;
  cooking_oil_id uuid;
  crates_id uuid;
begin
  select id into seed_user_id from auth.users order by created_at limit 1;
  if seed_user_id is null then raise exception 'Create an Auth user before running this seed'; end if;
  select workspace_id into seed_workspace_id
    from public.members where user_id = seed_user_id order by created_at limit 1;
  if seed_workspace_id is null then
    insert into public.workspaces(name, created_by) values ('SJ Demo Workspace', seed_user_id) returning id into seed_workspace_id;
    insert into public.members(workspace_id, user_id, role) values (seed_workspace_id, seed_user_id, 'owner');
  end if;
  insert into public.clients(workspace_id, name, contact) values (seed_workspace_id, 'Northstar Foods', 'ops@northstar.example') returning id into northstar_id;
  insert into public.clients(workspace_id, name, contact) values (seed_workspace_id, 'Greenfield Market', 'warehouse@greenfield.example') returning id into greenfield_id;
  insert into public.items(workspace_id, client_id, name, sku, unit, reorder_level) values (seed_workspace_id, northstar_id, 'Cartons', 'NS-CARTON', 'units', 30) returning id into cartons_id;
  insert into public.items(workspace_id, client_id, name, sku, unit, reorder_level) values (seed_workspace_id, northstar_id, 'Beverage crates', 'NS-CRATE', 'crates', 20) returning id into beverage_id;
  insert into public.items(workspace_id, client_id, name, sku, unit, reorder_level) values (seed_workspace_id, northstar_id, 'Rice bags', 'NS-RICE', 'bags', 15) returning id into rice_id;
  insert into public.items(workspace_id, client_id, name, sku, unit, reorder_level) values (seed_workspace_id, greenfield_id, 'Cooking oil', 'GM-OIL', 'cartons', 10) returning id into cooking_oil_id;
  insert into public.items(workspace_id, client_id, name, sku, unit, reorder_level) values (seed_workspace_id, greenfield_id, 'Beverage crates', 'GM-CRATE', 'crates', 12) returning id into crates_id;
  insert into public.movements(id, workspace_id, item_id, user_id, type, qty, reference, note, created_at) values
    (gen_random_uuid(), seed_workspace_id, cartons_id, seed_user_id, 'in', 240, 'GRN-1001', 'Opening receipt', now() - interval '2 days'),
    (gen_random_uuid(), seed_workspace_id, cartons_id, seed_user_id, 'out', 24, 'DSP-1001', 'Client dispatch', now() - interval '1 day'),
    (gen_random_uuid(), seed_workspace_id, beverage_id, seed_user_id, 'in', 80, 'GRN-1002', 'Opening receipt', now() - interval '1 day'),
    (gen_random_uuid(), seed_workspace_id, rice_id, seed_user_id, 'in', 60, 'GRN-1003', 'Opening receipt', now() - interval '3 hours'),
    (gen_random_uuid(), seed_workspace_id, cooking_oil_id, seed_user_id, 'in', 45, 'GRN-2001', 'Supplier delivery', now() - interval '2 hours'),
    (gen_random_uuid(), seed_workspace_id, cooking_oil_id, seed_user_id, 'out', 8, 'DSP-2001', 'Client delivery', now() - interval '1 hour'),
    (gen_random_uuid(), seed_workspace_id, crates_id, seed_user_id, 'in', 32, 'GRN-2002', 'Supplier delivery', now() - interval '30 minutes');
end;
$$;
