-- The first-owner setup script uses the server-only secret key to create the
-- initial workspace and owner membership after creating the Auth user.
-- Keep these privileges scoped to the two rows it needs to write/read.
grant select, insert on public.workspaces to service_role;
grant insert on public.members to service_role;
