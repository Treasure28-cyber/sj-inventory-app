# Supabase Auth setup

1. Apply the migration in `supabase/migrations` to the Supabase project.
2. Copy `.env.example` to `.env.local` and fill in the project URL, anon key, service role key, initial owner email/password, and workspace name.
3. Install dependencies, then run `npm run setup:first-user` once. The script creates a confirmed email/password Auth account, its workspace, and its `owner` membership row.
4. Remove `SUPABASE_SERVICE_ROLE_KEY` and the initial password from `.env.local` after setup. Keep the public URL and anon key for the app.
5. Start the app. Unauthenticated requests go to `/login`; Supabase cookie sessions are refreshed by middleware and persist across visits.

There is intentionally no in-app sign-up flow. To add a member later, first create their Auth account in Supabase, then insert a `public.members` row for the existing workspace and the new Auth user with role `staff`. Workspace membership policies then give them access to that workspace's data.
