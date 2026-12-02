import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, LogOut, ShieldCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "./actions";

// Settings is personalized and reads the signed-in user's request cookies.
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl bg-[#f8fbff] px-4 py-6 sm:px-8 sm:py-8">
      <Link href="/" className="mb-6 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 sm:w-auto">
        <ArrowLeft size={16} aria-hidden="true" /> Back to dashboard
      </Link>
      <p className="text-sm font-medium text-primary">Account</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">Settings</h1>
      <p className="mt-2 text-sm text-muted">Manage your signed-in account.</p>
      <section className="mt-7 rounded-2xl border border-border bg-white p-5 sm:p-6">
        <div className="flex items-start gap-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface text-primary"><ShieldCheck size={20} /></span>
          <div className="min-w-0"><h2 className="text-sm font-semibold text-foreground">Signed in</h2><p className="mt-1 break-all text-sm text-muted">{user.email}</p></div>
        </div>
      </section>
      <section className="mt-4 rounded-2xl border border-border bg-white p-5 sm:p-6">
        <form action={signOut} className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0"><h2 className="text-sm font-semibold text-foreground">Sign out</h2><p className="mt-1 text-xs text-muted">End this session on this device.</p></div>
          <button type="submit" className="inline-flex min-h-11 w-full shrink-0 items-center justify-center gap-2 rounded-xl border border-border px-4 text-sm font-medium text-slate-700 transition hover:bg-surface focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-100 sm:w-auto"><LogOut size={16} /> Sign out</button>
        </form>
      </section>
    </main>
  );
}
