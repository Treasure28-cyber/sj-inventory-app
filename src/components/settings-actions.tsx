"use client";

import { useMemo, useState } from "react";
import { Download, LogOut } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { signOut } from "@/app/settings/actions";
import { ActionFeedback } from "@/components/action-feedback";
import { inventoryDb } from "@/lib/inventory-db";
import { formatErrorDetails } from "@/lib/error-details";
import { redirectToSignIn, requireActiveSession } from "@/lib/auth-session";

const exportTables = ["workspaces", "members", "clients", "items", "movements", "riders", "dispatch_runs", "dispatch_run_lines"] as const;

export function ExportAllData() {
  const supabase = useMemo(() => createClient(), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState("");
  const [message, setMessage] = useState("");

  async function exportData() {
    setBusy(true); setError(""); setDetail(""); setMessage("");
    try {
      await requireActiveSession(supabase);
      const tables = await Promise.all(exportTables.map(async (table) => {
        const { data, error: queryError } = await supabase.from(table).select("*");
        if (queryError) throw new Error(`${table}: ${queryError.message}`);
        return [table, data ?? []] as const;
      }));
      const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), data: Object.fromEntries(tables) }, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a"); link.href = url; link.download = `sj-inventory-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(link); link.click(); link.remove(); URL.revokeObjectURL(url);
      setMessage("Your data export is ready.");
    } catch (cause) {
      if (redirectToSignIn(cause)) return;
      setError("Couldn't export your data. Check your connection and try again.");
      setDetail(formatErrorDetails(cause));
    } finally { setBusy(false); }
  }

  return <section className="mt-5 rounded-2xl border border-border bg-white p-5 sm:p-6">
    <h2 className="text-sm font-semibold text-foreground">Your data</h2>
    <p className="mt-1 text-sm text-muted">Download your business records as a JSON file.</p>
    {error && <div className="mt-3"><ActionFeedback kind="error" message={error} details={detail} onDismiss={() => { setError(""); setDetail(""); }} /></div>}
    {message && <div className="mt-3"><ActionFeedback kind="success" message={message} onDismiss={() => setMessage("")} /></div>}
    <button type="button" disabled={busy} onClick={() => void exportData()} className="mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border px-4 text-sm font-semibold text-primary disabled:opacity-60"><Download size={16} />{busy ? "Preparing export…" : "Export all data"}</button>
  </section>;
}

export function SignOutConfirmation() {
  const [confirming, setConfirming] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  async function beginConfirmation() {
    const storedWorkspace = await inventoryDb.settings.get("workspaceId");
    const pending = storedWorkspace
      ? await inventoryDb.movements.where("workspaceId").equals(storedWorkspace.value).filter((movement) => movement.syncStatus !== "synced").count()
      : await inventoryDb.movements.filter((movement) => movement.syncStatus !== "synced").count();
    setPendingCount(pending);
    setConfirming(true);
  }
  return <div className="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
    <div className="min-w-0"><h3 className="text-sm font-semibold text-foreground">Sign out</h3><p className="mt-1 text-sm text-muted">End your session on this device.</p></div>
    {!confirming ? <button type="button" onClick={() => void beginConfirmation()} className="ui-button-danger inline-flex min-h-11 w-full shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold sm:w-auto"><LogOut size={16} /> Sign out</button>
      : <div className="flex flex-col gap-2 sm:items-end"><p className="text-sm font-semibold text-foreground">Sign out of this device?</p>{pendingCount > 0 && <p role="alert" className="max-w-md text-sm text-primary">{pendingCount} saved {pendingCount === 1 ? "entry is" : "entries are"} waiting to upload. Signing out keeps them on this phone; sign in again to upload.</p>}<div className="flex gap-2"><button type="button" onClick={() => setConfirming(false)} className="min-h-11 rounded-xl border border-border px-4 text-sm font-semibold">Cancel</button><form action={signOut}><button type="submit" className="ui-button-danger min-h-11 rounded-xl px-4 text-sm font-semibold">Yes, sign out</button></form></div></div>}
  </div>;
}
