import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, LogOut } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "./actions";
import { RiderManagement } from "@/components/rider-management";
import { FeedbackPreferences } from "@/components/feedback-preferences";

// Settings is personalized and reads the signed-in user's request cookies.
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const metadataName = [user.user_metadata?.full_name, user.user_metadata?.name, user.user_metadata?.display_name]
    .find((value) => typeof value === "string" && value.trim());
  const displayName = typeof metadataName === "string" ? metadataName.trim() : user.email?.split("@")[0] ?? "Workspace member";
  const initials = displayName.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "SJ";
  const { data: membership } = await supabase.from("members")
    .select("workspace_id,role")
    .eq("user_id", user.id)
    .limit(1)
    .maybeSingle();
  const { data: workspace } = membership
    ? await supabase.from("workspaces").select("name").eq("id", membership.workspace_id).maybeSingle()
    : { data: null };
  const workspaceDetails = [workspace?.name, membership?.role ? membership.role[0].toUpperCase() + membership.role.slice(1) : null].filter(Boolean).join(" / ");

  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl bg-[#f8fbff] px-4 py-6 sm:px-8 sm:py-8">
      <Link href="/" className="mb-6 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 sm:w-auto">
        <ArrowLeft size={16} aria-hidden="true" /> Back to dashboard
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">Settings</h1>
      <p className="mt-2 text-sm text-muted">Your profile and account access.</p>
      <section className="mt-7 rounded-2xl border border-border bg-white p-5 sm:p-6">
        <div className="flex items-center gap-4 sm:gap-5">
          <span aria-hidden="true" className="flex size-14 shrink-0 items-center justify-center rounded-full bg-primary text-lg font-semibold text-white sm:size-16">{initials}</span>
          <div className="min-w-0"><h2 className="truncate text-lg font-semibold text-foreground sm:text-xl">{displayName}</h2><p className="mt-1 break-all text-sm text-muted">{user.email}</p><p className="mt-1 text-sm text-muted">{workspaceDetails || "No business linked"}</p></div>
        </div>
      </section>
      <RiderManagement />
      <FeedbackPreferences />
      <section className="mt-5 overflow-hidden rounded-2xl border border-border bg-white">
        <div className="border-b border-border bg-slate-50 px-5 py-4 sm:px-6"><h2 className="text-sm font-semibold text-foreground">Account</h2></div>
        <form action={signOut} className="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="min-w-0"><h3 className="text-sm font-semibold text-error">Sign out</h3><p className="mt-1 text-sm text-muted">End this session on this device. Other devices stay signed in.</p></div>
          <button type="submit" className="ui-button-danger inline-flex min-h-11 w-full shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold sm:w-auto"><LogOut size={16} /> Sign out</button>
        </form>
      </section>
      <p className="mt-6 text-xs text-muted">SJ Inventory{workspace?.name ? ` / ${workspace.name}` : ""}</p>
    </main>
  );
}
