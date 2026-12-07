"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { LoaderCircle, Pencil, Plus, UserRound, UserRoundX } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { inventoryDb, type CachedRider } from "@/lib/inventory-db";
import { ActionFeedback } from "@/components/action-feedback";
import { playActionFeedback } from "@/lib/action-feedback";
import { formatErrorDetails } from "@/lib/error-details";
import { redirectToSignIn, requireActiveSession } from "@/lib/auth-session";

export function RiderManagement() {
  const supabase = useMemo(() => createClient(), []);
  const [workspaceId, setWorkspaceId] = useState("");
  const [riders, setRiders] = useState<CachedRider[]>([]);
  const [name, setName] = useState("");
  const [editingId, setEditingId] = useState("");
  const [editName, setEditName] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [errorDetail, setErrorDetail] = useState("");
  const [errorFieldId, setErrorFieldId] = useState<string | undefined>();
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    const session = await requireActiveSession(supabase);
    const { data: member, error: memberError } = await supabase.from("members").select("workspace_id").eq("user_id", session.user.id).limit(1).maybeSingle();
    if (memberError) throw memberError;
    if (!member) throw new Error("Your account is not linked to a business.");
    const wid = member.workspace_id as string;
    const { data, error: riderError } = await supabase.from("riders").select("id,workspace_id,name,active").eq("workspace_id", wid).order("name");
    if (riderError) throw riderError;
    const values: CachedRider[] = data.map((r) => ({ id: r.id, workspaceId: r.workspace_id, name: r.name, active: r.active }));
    setWorkspaceId(wid); setRiders(values);
    await inventoryDb.riders.where("workspaceId").equals(wid).delete();
    await inventoryDb.riders.bulkPut(values);
  }, [supabase]);

  useEffect(() => { void refresh().catch((e) => { if (!redirectToSignIn(e)) { setError("Couldn't load the rider list. Refresh and try again."); setErrorDetail(formatErrorDetails(e)); } }).finally(() => setLoading(false)); }, [refresh]);

  async function addRider(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!navigator.onLine) { setError("You’re offline. Try again when you’re back online."); return; }
    if (!name.trim()) { setError("Enter the rider’s name."); setErrorFieldId("new-rider-name"); return; }
    setBusy(true); setError(""); setErrorDetail(""); setErrorFieldId(undefined); setMessage("");
    try {
      const { data, error: insertError } = await supabase.from("riders").insert({ workspace_id: workspaceId, name: name.trim(), active: true }).select("id,workspace_id,name,active").single();
      if (insertError) throw insertError;
      const rider = { id: data.id, workspaceId: data.workspace_id, name: data.name, active: data.active };
      setRiders((current) => [...current, rider].sort((a, b) => a.name.localeCompare(b.name)));
      await inventoryDb.riders.put(rider);
      setName(""); setMessage(`${rider.name} added.`); playActionFeedback();
    } catch (e) { if (!redirectToSignIn(e)) { setError("Couldn't add this rider. Check the name and try again."); setErrorDetail(formatErrorDetails(e)); } }
    finally { setBusy(false); }
  }

  async function renameRider(rider: CachedRider) {
    if (!navigator.onLine) { setError("You’re offline. Try again when you’re back online."); return; }
    if (!editName.trim()) { setError("Enter the rider’s name."); setErrorFieldId(`edit-rider-name-${rider.id}`); return; }
    setBusy(true); setError(""); setErrorDetail(""); setErrorFieldId(undefined); setMessage("");
    try {
      const { error: updateError } = await supabase.from("riders").update({ name: editName.trim() }).eq("workspace_id", workspaceId).eq("id", rider.id);
      if (updateError) throw updateError;
      const updated = { ...rider, name: editName.trim() };
      setRiders((current) => current.map((r) => r.id === rider.id ? updated : r).sort((a, b) => a.name.localeCompare(b.name)));
      await inventoryDb.riders.put(updated); setEditingId(""); setMessage(`${updated.name} renamed.`); playActionFeedback();
    } catch (e) { if (!redirectToSignIn(e)) { setError("Couldn't rename this rider. Check the name and try again."); setErrorDetail(formatErrorDetails(e)); } }
    finally { setBusy(false); }
  }

  async function removeRider(rider: CachedRider) {
    if (!navigator.onLine) { setError("You’re offline. Try again when you’re back online."); return; }
    setBusy(true); setError(""); setErrorDetail(""); setErrorFieldId(undefined); setMessage("");
    try {
      const [historyResult, runResult] = await Promise.all([
        supabase.from("movements").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("rider_id", rider.id),
        supabase.from("dispatch_runs").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("rider_id", rider.id),
      ]);
      if (historyResult.error) throw historyResult.error;
      if (runResult.error) throw runResult.error;
      if ((historyResult.count ?? 0) > 0 || (runResult.count ?? 0) > 0) {
        const { error: deactivateError } = await supabase.from("riders").update({ active: false }).eq("workspace_id", workspaceId).eq("id", rider.id);
        if (deactivateError) throw deactivateError;
        setRiders((current) => current.map((r) => r.id === rider.id ? { ...r, active: false } : r));
        await inventoryDb.riders.put({ ...rider, active: false });
        setMessage(`${rider.name} deactivated. Their history is preserved.`); playActionFeedback();
      } else {
        const { error: deleteError } = await supabase.from("riders").delete().eq("workspace_id", workspaceId).eq("id", rider.id);
        if (deleteError) throw deleteError;
        setRiders((current) => current.filter((r) => r.id !== rider.id));
        await inventoryDb.riders.delete(rider.id); setMessage(`${rider.name} removed.`); playActionFeedback();
      }
    } catch (e) { if (!redirectToSignIn(e)) { setError("Couldn't remove this rider. Try again."); setErrorDetail(formatErrorDetails(e)); } }
    finally { setBusy(false); }
  }

  const active = riders.filter((r) => r.active);
  const inactive = riders.filter((r) => !r.active);
  const addDisabledReason = loading ? "Loading riders…" : !workspaceId ? "Your account is not linked to a business." : busy ? "Saving rider…" : "";
  return <section className="mt-5 overflow-hidden rounded-2xl border border-border bg-white">
    <div className="border-b border-border bg-slate-50 px-5 py-4 sm:px-6"><h2 className="text-sm font-semibold text-foreground">Riders</h2><p className="mt-1 text-xs text-muted">Add and maintain the active rider list used by Dispatch.</p></div>
    <div className="p-5 sm:p-6">
      {error && <div className="mb-4"><ActionFeedback kind="error" message={error} details={errorDetail || undefined} fieldId={errorFieldId} onDismiss={() => { setError(""); setErrorDetail(""); setErrorFieldId(undefined); }} /></div>}
      {message && <div className="mb-4"><ActionFeedback kind="success" message={message} onDismiss={() => setMessage("")} /></div>}
      <form onSubmit={addRider} className="flex flex-col gap-2 sm:flex-row"><label className="sr-only" htmlFor="new-rider-name">Rider name</label><input id="new-rider-name" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} placeholder="Rider name" className="h-12 min-w-0 flex-1 rounded-xl border border-border px-4 text-base outline-none focus:border-primary focus:ring-4 focus:ring-blue-100" /><button type="submit" disabled={busy || loading || !workspaceId} title={addDisabledReason || undefined} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-dark disabled:opacity-60">{busy ? <LoaderCircle size={16} className="animate-spin" /> : <Plus size={17} />}Add rider</button></form>
      {addDisabledReason && <p className="mt-2 text-xs text-muted">{addDisabledReason}</p>}
      <p className="mt-2 text-xs text-muted">Adding, renaming, and removing riders requires an internet connection.</p>
      {loading ? <p className="mt-5 text-sm text-muted">Loading riders…</p> : <div className="mt-5 divide-y divide-border">{active.map((rider) => <div key={rider.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center"><UserRound size={18} className="hidden text-muted sm:block" />{editingId === rider.id ? <><input id={`edit-rider-name-${rider.id}`} autoFocus autoComplete="off" value={editName} onChange={(e) => setEditName(e.target.value)} aria-label={`New name for ${rider.name}`} className="h-11 min-w-0 flex-1 rounded-lg border border-border px-3 text-base" /><button type="button" disabled={busy} onClick={() => void renameRider(rider)} className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-white">Save name</button><button type="button" onClick={() => setEditingId("")} className="min-h-11 rounded-lg px-3 text-sm text-muted">Cancel</button></> : <><span className="flex-1 text-sm font-medium text-foreground">{rider.name}</span><button type="button" disabled={busy} onClick={() => { setEditingId(rider.id); setEditName(rider.name); setError(""); }} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border px-3 text-sm font-medium text-primary"><Pencil size={15} />Rename</button><button type="button" disabled={busy} onClick={() => void removeRider(rider)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium text-error hover:bg-red-50"><UserRoundX size={16} />Remove</button></>}</div>)}{!active.length && <p className="py-4 text-sm text-muted">No active riders yet.</p>}</div>}
      {inactive.length > 0 && <div className="mt-5 rounded-xl border border-border bg-slate-50 p-4"><h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Deactivated riders</h3><ul className="mt-2 space-y-2">{inactive.map((r) => <li key={r.id} className="flex items-center justify-between gap-3 text-sm"><span>{r.name}</span><button type="button" disabled={busy || !navigator.onLine} onClick={async () => { setBusy(true); setError(""); try { const { error: e } = await supabase.from("riders").update({ active: true }).eq("workspace_id", workspaceId).eq("id", r.id); if (e) throw e; const next = { ...r, active: true }; setRiders((current) => current.map((x) => x.id === r.id ? next : x)); await inventoryDb.riders.put(next); setMessage(`${r.name} reactivated.`); playActionFeedback(); } catch (e) { setError("Couldn't reactivate this rider. Try again."); setErrorDetail(formatErrorDetails(e)); } finally { setBusy(false); } }} className="min-h-10 rounded-lg border border-border px-3 text-xs font-semibold text-primary">Reactivate</button></li>)}</ul></div>}
    </div>
  </section>;
}
