import { createClient } from "@supabase/supabase-js";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

const required = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "INITIAL_OWNER_EMAIL",
  "INITIAL_OWNER_PASSWORD",
];
const missing = required.filter((name) => !process.env[name]);
if (missing.length) {
  throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
}

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const email = process.env.INITIAL_OWNER_EMAIL.trim().toLowerCase();
const password = process.env.INITIAL_OWNER_PASSWORD;
const workspaceName = process.env.INITIAL_WORKSPACE_NAME?.trim() || "SJ Logistics";

const { data: created, error: createError } = await supabase.auth.admin.createUser({
  email,
  password,
  email_confirm: true,
  user_metadata: { display_name: "Workspace owner" },
});
if (createError) throw new Error(`Could not create the initial Auth user: ${createError.message}`);

const userId = created.user.id;
const { data: workspace, error: workspaceError } = await supabase
  .from("workspaces")
  .insert({ name: workspaceName, created_by: userId })
  .select("id")
  .single();
if (workspaceError) throw new Error(`Auth user was created, but workspace creation failed: ${workspaceError.message}`);

const { error: memberError } = await supabase
  .from("members")
  .insert({ workspace_id: workspace.id, user_id: userId, role: "owner" });
if (memberError) throw new Error(`Auth user and workspace were created, but owner membership failed: ${memberError.message}`);

console.log(`Created the initial owner and workspace “${workspaceName}”.`);
console.log("Add future members by inserting rows into public.members with role 'staff'.");
