"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Clock3, RefreshCw, WifiOff } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { inventoryDb, type LocalMovement } from "@/lib/inventory-db";
import { discardFailedMovements, syncPendingMovements } from "@/lib/movement-sync";
import { discardFailedSettlements, syncPendingSettlements } from "@/lib/settlement-sync";
import { formatErrorDetails } from "@/lib/error-details";
import { redirectToSignIn, requireActiveSession } from "@/lib/auth-session";

type QueueState = { count: number; rejected: number; failed: boolean; detail: string; permanent: boolean };

export function UploadStatus({ settings = false }: { settings?: boolean }) {
  const supabase = useMemo(() => createClient(), []);
  const [online, setOnline] = useState(true);
  const [queue, setQueue] = useState<QueueState>({ count: 0, rejected: 0, failed: false, detail: "", permanent: false });
  const [busy, setBusy] = useState(false);
  const retryLock = useRef(false);

  const refresh = useCallback(async () => {
    const storedWorkspace = await inventoryDb.settings.get("workspaceId");
    const rows: LocalMovement[] = storedWorkspace
      ? await inventoryDb.movements.where("workspaceId").equals(storedWorkspace.value).toArray()
      : [];
    const waiting = rows.filter((row) => row.syncStatus !== "synced");
    const permanent = waiting.filter((row) => row.syncStatus === "failed" && (row.includedInBase || /code:\s*(23505|23514|23503|23502|22P02)/i.test(row.syncError ?? "")));
    const failed = waiting.filter((row) => row.syncStatus === "failed" && !permanent.includes(row));
    const settlements = storedWorkspace
      ? await inventoryDb.settlements.where("workspaceId").equals(storedWorkspace.value).toArray()
      : [];
    const waitingSettlements = settlements.filter((row) => row.syncStatus !== "synced");
    const permanentSettlements = waitingSettlements.filter((row) => row.syncStatus === "failed" && /code:\s*(23505|23514|23503|23502|22P02)/i.test(row.syncError ?? ""));
    const failedSettlement = waitingSettlements.find((row) => row.syncStatus === "failed" && !permanentSettlements.includes(row));
    const rejected = permanent.length + permanentSettlements.length;
    const nextQueue = { count: waiting.length + waitingSettlements.length, rejected, failed: failed.length > 0 || Boolean(failedSettlement) || rejected > 0, detail: permanent[0]?.syncError ?? permanentSettlements[0]?.syncError ?? failed[0]?.syncError ?? failedSettlement?.syncError ?? "", permanent: rejected > 0 };
    setQueue((current) => current.count === nextQueue.count && current.rejected === nextQueue.rejected && current.failed === nextQueue.failed && current.detail === nextQueue.detail && current.permanent === nextQueue.permanent ? current : nextQueue);
  }, []);

  const retry = useCallback(async () => {
    if (!navigator.onLine || retryLock.current) return;
    retryLock.current = true;
    setBusy(true);
    try {
      const [session, storedWorkspace] = await Promise.all([
        requireActiveSession(supabase), inventoryDb.settings.get("workspaceId"),
      ]);
      if (!storedWorkspace?.value) throw new Error("Sign in and open your business before uploading saved entries.");
      const result = await syncPendingMovements(supabase, { workspaceId: storedWorkspace.value, userId: session.user.id }, () => {});
      const settlementResult = await syncPendingSettlements(supabase, storedWorkspace.value);
      await refresh();
      if (result.synced + settlementResult.synced > 0 || result.permanentFailures + settlementResult.permanentFailures > 0) window.dispatchEvent(new Event("sj-inventory-updated"));
      if (result.failed || settlementResult.failed) setQueue((current) => ({ ...current, failed: true, permanent: result.permanentFailures > 0 || settlementResult.permanentFailures > 0 || /code:\s*(23505|23514|23503|23502|22P02)/i.test(result.errors[0] ?? settlementResult.errors[0] ?? ""), detail: result.errors[0] ?? settlementResult.errors[0] ?? current.detail }));
    } catch (error) {
      if (redirectToSignIn(error)) return;
      setQueue((current) => ({ ...current, failed: true, detail: formatErrorDetails(error) }));
    } finally { retryLock.current = false; setBusy(false); }
  }, [refresh, supabase]);

  useEffect(() => {
    const updateOnline = () => { setOnline(navigator.onLine); if (navigator.onLine) void retry(); };
    const requestUpload = () => void retry();
    updateOnline();
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1500);
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    window.addEventListener("sj-inventory-updated", refresh);
    window.addEventListener("sj-inventory-upload-request", requestUpload);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
      window.removeEventListener("sj-inventory-updated", refresh);
      window.removeEventListener("sj-inventory-upload-request", requestUpload);
    };
  }, [refresh, retry]);

  if (settings) return <section className="mt-5 rounded-2xl border border-border bg-white p-5 sm:p-6" aria-live="polite">
    <h2 className="text-sm font-semibold text-foreground">Saved entries</h2>
    {online && queue.count === 0 ? <p className="mt-2 flex items-center gap-2 text-sm text-emerald-800"><CheckCircle2 size={17} />All saved</p>
      : <p className="mt-2 text-sm text-muted">{!online ? "Entries are saved on this phone and will upload when you're back online." : queue.permanent ? `This entry can't be saved: ${queue.detail}` : queue.failed ? "Couldn't upload. Tap to try again." : `${queue.count} ${queue.count === 1 ? "entry" : "entries"} waiting to upload.`}</p>}
    {online && queue.permanent && <button type="button" onClick={async () => { const storedWorkspace = await inventoryDb.settings.get("workspaceId"); if (storedWorkspace?.value) { await discardFailedMovements(storedWorkspace.value); await discardFailedSettlements(storedWorkspace.value); } await refresh(); }} className="mt-3 min-h-12 rounded-xl border border-primary px-4 text-sm font-semibold text-primary">{queue.rejected > 1 ? `Discard all (${queue.rejected})` : "Discard this entry"}</button>}
  </section>;

  if (online && queue.count === 0) return null;
  const failed = online && queue.failed;
  const offline = !online;
  const tone = failed ? "border-red-200 bg-red-50 text-red-800" : offline ? "border-blue-900 bg-blue-950 text-white" : "border-blue-200 bg-blue-50 text-blue-900";
  const label = queue.permanent ? `This entry can't be saved: ${queue.detail}` : failed ? "Couldn't upload. Tap to try again" : offline ? "Entries are saved on this phone and will upload when you're back online" : `${queue.count} ${queue.count === 1 ? "entry" : "entries"} waiting to upload`;
  const Icon = failed ? RefreshCw : offline ? WifiOff : Clock3;
  return <div role={failed ? "alert" : "status"} aria-live={failed ? "assertive" : "polite"} className={`fixed bottom-24 left-3 right-3 z-40 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs shadow-lg sm:static sm:left-auto sm:right-auto sm:bottom-auto sm:z-auto sm:shadow-none ${tone}`}>
    <Icon size={15} aria-hidden="true" />
    <span className="min-w-0 flex-1">{label}{queue.permanent && queue.rejected > 1 ? ` (${queue.rejected})` : failed && queue.count > 1 ? ` (${queue.count})` : ""}</span>
    {!offline && queue.permanent ? <button type="button" onClick={async () => { const storedWorkspace = await inventoryDb.settings.get("workspaceId"); if (storedWorkspace?.value) { await discardFailedMovements(storedWorkspace.value); await discardFailedSettlements(storedWorkspace.value); } await refresh(); }} className="min-h-9 shrink-0 rounded-lg border border-current px-3 font-semibold">{queue.rejected > 1 ? `Discard all (${queue.rejected})` : "Discard this entry"}</button> : !offline && <button type="button" disabled={busy} onClick={() => void retry()} className="min-h-9 shrink-0 rounded-lg border border-current px-3 font-semibold disabled:opacity-60">{busy ? "Uploading…" : failed ? "Try again" : "Upload now"}</button>}
    {queue.detail && <details className="max-w-36 shrink-0"><summary className="cursor-pointer">Details</summary><pre className="absolute right-3 z-20 mt-1 max-w-[min(90vw,28rem)] whitespace-pre-wrap break-all rounded-lg border border-border bg-white p-3 font-mono text-xs text-foreground shadow-lg">{queue.detail}</pre></details>}
  </div>;
}
