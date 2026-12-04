-- One dispatch run can contain any number of product lines. Each line points
-- to the immutable Out movement that records the goods taken by the rider.
create table public.dispatch_run_lines (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  run_id uuid not null,
  movement_id uuid not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, movement_id),
  foreign key (workspace_id, run_id) references public.dispatch_runs(workspace_id, id),
  foreign key (workspace_id, movement_id) references public.movements(workspace_id, id)
);
alter table public.dispatch_run_lines enable row level security;
create policy "workspace members can read dispatch run lines" on public.dispatch_run_lines
  for select to authenticated using (public.is_workspace_member(workspace_id));
create policy "workspace members can add dispatch run lines" on public.dispatch_run_lines
  for insert to authenticated with check (public.is_workspace_member(workspace_id));
grant select, insert on public.dispatch_run_lines to authenticated;
