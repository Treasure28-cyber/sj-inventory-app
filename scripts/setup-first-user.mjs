import { createClient } from "@supabase/supabase-js";
import { createRequire } from "node:module";

// @next/env is CommonJS in Next.js 15. Use require so this setup script also
// works when Node executes it as ESM (including Node 24).
const require = createRequire(import.meta.url);
const { loadEnvConfig } = require("@next/env");

loadEnvConfig(process.cwd());

const required = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "INITIAL_OWNER_EMAIL",
  "INITIAL_OWNER_PASSWORD",
];
const secretKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!secretKey) required.push("SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY)");
const missing = required.filter((name) => !process.env[name]);
if (missing.length) {
  throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
}

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, secretKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  { auth: { autoRefreshToken: false, persistSession: false } },
);
const email = process.env.INITIAL_OWNER_EMAIL.trim().toLowerCase();
const password = process.env.INITIAL_OWNER_PASSWORD;
const workspaceName = process.env.INITIAL_WORKSPACE_NAME?.trim() || "SJ Logistics";

// First attempt sign-in so a prior partial run can resume without trying to
// create the same Auth user again. If no account exists yet, create it via the
// admin API and then sign in through the publishable client for RLS writes.
let { data: signedIn, error: signInError } = await supabase.auth.signInWithPassword({ email, password });
if (signInError) {
  const { error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { display_name: "Workspace owner" },
  });
  if (createError) {
    throw new Error(`Could not create the initial Auth user: ${createError.message}. If this account was created by an earlier run, verify INITIAL_OWNER_EMAIL and INITIAL_OWNER_PASSWORD match that account.`);
  }
  const result = await supabase.auth.signInWithPassword({ email, password });
  signedIn = result.data;
  signInError = result.error;
}
if (signInError || !signedIn.user) {
  throw new Error(`Could not sign in as the initial owner: ${signInError?.message || "No user returned"}`);
}

const userId = signedIn.user.id;
const { data: workspace, error: workspaceError } = await admin
  .from("workspaces")
  .insert({ name: workspaceName, created_by: userId })
  .select("id")
  .single();
if (workspaceError) throw new Error(`Auth user was created, but workspace creation failed: ${workspaceError.message}`);

const { error: memberError } = await admin
  .from("members")
  .insert({ workspace_id: workspace.id, user_id: userId, role: "owner" });
if (memberError) throw new Error(`Auth user and workspace were created, but owner membership failed: ${memberError.message}`);

console.log(`Created the initial owner and workspace “${workspaceName}”.`);
console.log("Sign in at /login with INITIAL_OWNER_EMAIL and INITIAL_OWNER_PASSWORD.");
console.log("Add future members through Supabase Auth and public.members with role 'staff'.");
