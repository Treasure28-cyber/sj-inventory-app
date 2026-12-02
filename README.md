# SJ Inventory

A mobile first inventory app for recording client goods received and dispatched. Stock is derived from append only movements. The app saves a movement in IndexedDB before attempting to sync it to Supabase.

## Requirements

- Node.js 20 or later and npm
- A Supabase project
- Vercel for hosted deployment and the nightly cron

## Local setup

1. Install packages: `npm install`.
2. Copy `.env.example` to `.env.local` and fill in the values below.
3. Install the Supabase CLI, then link and apply migrations:

   ```sh
   supabase login
   supabase link --project-ref YOUR_PROJECT_REF
   supabase db push
   ```

   The migrations create the inventory tables, views, RLS policies, and private `movement-exports` storage bucket.
4. Create the first login and owner workspace membership once:

   ```sh
   npm run setup:first-user
   ```

   The setup script uses the service role key and the `INITIAL_OWNER_*` values. Keep those values private. Additional users can later be created in Supabase Auth and added by inserting their membership row; no membership screen is needed.
5. Start the app with `npm run dev`, then open http://localhost:3000.

You do not need to import this app's source code into Supabase to connect it. The Next.js app connects using the project URL and API keys. Apply the SQL migrations to create its database objects; connect the GitHub repository to Vercel later to deploy the web app.

## Environment variables

| Variable | Used by | Description |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Browser and server | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Browser and server | Supabase publishable key; table access remains protected by RLS |
| `SUPABASE_SECRET_KEY` | Server scripts and cron only | Secret key for first-user setup and the scheduled full movement export; never prefix this with `NEXT_PUBLIC_` |
| `INITIAL_OWNER_EMAIL` | First-user script | Email for the first account |
| `INITIAL_OWNER_PASSWORD` | First-user script | Strong password for the first account |
| `INITIAL_WORKSPACE_NAME` | First-user script | Initial workspace name |
| `CRON_SECRET` | Vercel cron route | Long random bearer secret used to authorize the nightly CSV export |

The app also accepts the legacy `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` names as fallbacks. Generate a cron secret with `openssl rand -base64 32` or another secure random generator. Do not commit `.env.local` or production secrets.

## PWA and offline use

The app provides a web app manifest, SVG/PNG install icons, and a service worker. The service worker registers only in production builds. After the first online visit, the browser caches the offline page, manifest, icons, and Next.js static assets. Navigations that cannot reach the network show the cached offline shell. Once signed in and connected, the Record page caches workspace catalog data in IndexedDB and queues new movements locally; queued movements sync when the device reconnects. The first visit and login require a network connection. Install from the browser's install menu; production installation requires HTTPS.

## Nightly movement archive

`vercel.json` schedules `GET /api/cron/export-movements` daily at 02:00 UTC. The handler checks `Authorization: Bearer $CRON_SECRET`, pages through every movement using the server only service role key, and uploads a CSV to the private Supabase Storage bucket at `movement-exports/nightly/movements/YYYY-MM-DD.csv`. The same day's run replaces its object, so retries do not create duplicate files. The bucket is private; download it from Supabase Studio or through an authenticated server workflow.

To invoke the job locally, run the app with Supabase and cron variables set, then:

```sh
curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/export-movements
```

## Vercel deployment

1. Push the project to a Git provider and import it into Vercel.
2. Add the Supabase public URL and anon key, service role key, and a strong `CRON_SECRET` to Vercel Production environment variables. Add initial owner variables only if you still need to run the setup script from a trusted environment.
3. Apply Supabase migrations (`supabase db push`) and run first-user setup from a trusted local environment.
4. Deploy with `npm run build` locally or let Vercel build on deploy. `vercel.json` configures the nightly production cron; confirm Cron is enabled for the project plan. The cron request is protected by the configured bearer secret.
5. Open the production URL, sign in, then install the PWA from the browser menu.

## Development and checks

```sh
npm run dev
npm run lint
npm run test
npx tsc --noEmit
npx playwright install chromium
npm run test:e2e
```

The Playwright browser test uses a local Supabase API stub so the login, receipt, dispatch, and daily closing flow can be exercised without production data. It does not validate live Supabase credentials or deployment configuration. **Known issue (2026-12-02):** the final end-to-end attempt stopped at login because the local stub returned `invalid_grant` for the test credentials (`owner@example.com` / `test-password`). The login, In, Out, and closing report flow has not been verified automatically yet. The test is in `e2e/inventory-flow.e2e.ts`; after fixing the mock auth response, install Chromium with `npx playwright install chromium` and run `npm run test:e2e`.

## Manual login and stock-flow check

Use a Supabase project with migrations applied and an owner account created by `npm run setup:first-user`. Sign in at `http://localhost:3000/login`. If the workspace has no catalog entries, add one test client and item in Supabase Studio first; for example, insert them under the owner's workspace and set the item's unit to `units`. Avoid testing against goods where temporary test movements would affect live stock.

1. Open **Record**. Choose the test client and item. Select **In**, enter `10`, and save. Confirm the “Saved on this device” message appears.
2. Select **Out**. Choose the same item, enter `4`, set a destination such as `Test depot`, and save. The current on-hand should show `10` before the Out is recorded. Wait for the sync badge to show **All changes synced** while online.
3. Open **Reports** and select today's date. Find the client and item row. Confirm **Opening 0**, **In 10**, **Out 4**, and **Closing 6**. If using an existing test item with stock, the opening and closing values will include that starting balance.
4. Optionally turn off the network, reload a page to see the offline shell, then reconnect and confirm queued movements sync. Service worker behavior can be checked on the HTTPS deployment after the first online visit.
