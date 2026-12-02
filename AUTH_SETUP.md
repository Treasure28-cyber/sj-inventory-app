# Supabase Auth setup

1. Apply every SQL file in `supabase/migrations` to the Supabase project, in timestamp order. If you already applied the first three, also apply `20261202000400_first_owner_setup_grants.sql`.
2. Copy `.env.example` to `.env.local` and fill in the project URL, publishable key, secret key, initial owner email/password, and workspace name. The secret key stays server-side.
3. Set `INITIAL_OWNER_EMAIL` and `INITIAL_OWNER_PASSWORD` to your own development login details, then run `npm run setup:first-user`. This creates your confirmed Auth account, the initial workspace, and your `owner` membership so you can sign in and review the UI before the customer is added. If an earlier attempt created the Auth account but stopped before creating the workspace, rerun the command after applying all migrations; it will sign in with that account and continue.
4. Remove `INITIAL_OWNER_PASSWORD` from `.env.local` after setup. Keep `SUPABASE_SECRET_KEY` only in server-side environment configuration because the nightly export uses it; never expose it in browser code or commit it.
5. Start the app with `npm run dev` and sign in at `/login` using the email and password you configured. Unauthenticated requests go to `/login`; Supabase cookie sessions are refreshed by middleware and persist across visits.

There is intentionally no in-app sign-up flow. To add a member later, first create their Auth account in Supabase, then insert a `public.members` row for the existing workspace and the new Auth user with role `staff`. Workspace membership policies then give them access to that workspace's data.
