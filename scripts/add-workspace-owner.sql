-- Run in the Supabase SQL Editor as a database owner.
-- Replace these two values only. This adds an existing Auth user; it does not
-- create an Auth user or a workspace.
DO $add_workspace_owner$
DECLARE
  target_workspace_id uuid := 'REPLACE-WITH-WORKSPACE-UUID';
  target_owner_email text := 'REPLACE-WITH-OWNER-EMAIL';
  target_user_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.workspaces AS w WHERE w.id = target_workspace_id
  ) THEN
    RAISE EXCEPTION 'Workspace % was not found', target_workspace_id;
  END IF;

  SELECT u.id INTO target_user_id
  FROM auth.users AS u
  WHERE lower(trim(u.email)) = lower(trim(target_owner_email));
  IF target_user_id IS NULL THEN
    RAISE EXCEPTION 'Auth user with email % was not found', target_owner_email;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.members AS m
    WHERE m.workspace_id = target_workspace_id AND m.user_id = target_user_id
  ) THEN
    RAISE EXCEPTION 'This user is already a member of workspace %', target_workspace_id;
  END IF;

  INSERT INTO public.members (workspace_id, user_id, role)
  VALUES (target_workspace_id, target_user_id, 'owner');
END;
$add_workspace_owner$;
