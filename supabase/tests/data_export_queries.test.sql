-- Run after migrations against local Supabase; validates explicit export columns.
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'members' and column_name = 'user_id') then
    raise exception 'members.user_id is missing';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'members' and column_name = 'id') then
    raise exception 'Expected members schema without id column';
  end if;
  perform id,name,created_by,created_at from public.workspaces limit 0;
  perform workspace_id,user_id,role,created_at from public.members limit 0;
  perform id,workspace_id,name,contact,created_at from public.clients limit 0;
  perform id,workspace_id,client_id,name,sku,unit,reorder_level,created_at from public.items limit 0;
  perform id,workspace_id,item_id,user_id,type,qty,reference,destination,note,created_at,device_time,rider_id,run_id,amount_naira,source_movement_id,corrects_movement_id,cancels_dispatch from public.movements limit 0;
  perform id,workspace_id,name,active,created_at from public.riders limit 0;
  perform id,workspace_id,rider_id,reference,created_at from public.dispatch_runs limit 0;
  perform id,workspace_id,run_id,movement_id,created_at from public.dispatch_run_lines limit 0;
end $$;
