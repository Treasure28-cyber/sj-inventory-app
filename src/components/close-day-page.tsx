"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { LoaderCircle, Truck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { inventoryDb } from "@/lib/inventory-db";
import { requireActiveSession } from "@/lib/auth-session";
import { formatErrorDetails } from "@/lib/error-details";
import { fetchAllPages } from "@/lib/supabase-pagination";
import { createSettlementRequest, syncPendingSettlements } from "@/lib/settlement-sync";
import { StaleDataNotice } from "@/components/stale-data-notice";

type Movement = { id: string; workspace_id: string; item_id: string; user_id: string; type: "out" | "return" | "adjust"; qty: number; rider_id: string | null; run_id: string | null; source_movement_id: string | null; corrects_movement_id: string | null; note: string | null; destination: string | null; device_time: string | null; created_at: string };
type OutMovement = Omit<Movement, "type"> & { type: "out" };
type DispatchLine = { id: string; movementId: string; out: OutMovement; product: string; unit: string; riderId: string; riderName: string; destination: string; sentAt: string; returned: number; delivered: number; cancelled: number; remaining: number };
const formatTime = (value: string) => { const time = Date.parse(value); return Number.isFinite(time) ? new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(time) : "time unavailable"; };

export function CloseDayPage() {
  const supabase = useMemo(() => createClient(), []);
  const [lines, setLines] = useState<DispatchLine[]>([]);
  const [rawDebugRows, setRawDebugRows] = useState<unknown[]>([]);
  const [riders, setRiders] = useState<Array<{ id: string; name: string }>>([]);
  const [workspaceId, setWorkspaceId] = useState("");
  const [selectedRider, setSelectedRider] = useState("");
  const [returnedByLine, setReturnedByLine] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [message, setMessage] = useState("");
  const [markedAllDelivered, setMarkedAllDelivered] = useState(false);
  const [debugEnabled, setDebugEnabled] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true); setError(""); setRefreshFailed(false);
    try {
      const session = await requireActiveSession(supabase);
      const cachedWorkspace = await inventoryDb.settings.get("workspaceId");
      let wid = cachedWorkspace?.value ?? "";
      if (!wid) {
        const member = await supabase.from("members").select("workspace_id").eq("user_id", session.user.id).limit(1).maybeSingle();
        if (member.error) throw member.error;
        wid = String(member.data?.workspace_id ?? "");
      }
      setWorkspaceId(wid);
      if (!wid) { setLines([]); setRiders([]); return; }
      const [balanceRows, outRows, otherRows, riderRows, itemRows, rawDeliveryRows] = await Promise.all([
        fetchAllPages(supabase.from("dispatch_line_balances").select("dispatch_line_id,movement_id,rider_id,item_id,destination,sent_at,out_qty,returned,delivered,cancelled,remaining").eq("workspace_id", wid).order("sent_at", { ascending: false }).order("dispatch_line_id")),
        fetchAllPages(supabase.from("movement_entry_times").select("id,workspace_id,item_id,user_id,type,qty,rider_id,run_id,source_movement_id,corrects_movement_id,note,destination,device_time,created_at").eq("workspace_id", wid).eq("type", "out").order("id")),
        fetchAllPages(supabase.from("movement_entry_times").select("id,workspace_id,item_id,user_id,type,qty,rider_id,run_id,source_movement_id,corrects_movement_id,note,destination,device_time,created_at").eq("workspace_id", wid).in("type", ["return", "adjust"]).order("id")),
        fetchAllPages(supabase.from("riders").select("id,name").eq("workspace_id", wid).order("name").order("id")),
        fetchAllPages(supabase.from("items").select("id,name,unit").eq("workspace_id", wid).order("id")),
        fetchAllPages(supabase.from("dispatch_delivery_events").select("id,dispatch_line_id,qty_delta,event_type,created_at,device_time").eq("workspace_id", wid).order("id")),
      ]);
      const outById = new Map(outRows.map((row) => [row.id, row as OutMovement]));
      const itemById = new Map(itemRows.map((row) => [row.id, row]));
      const riderById = new Map(riderRows.map((row) => [row.id, row.name]));
      const nextLines: DispatchLine[] = balanceRows.flatMap((row) => {
        const item = itemById.get(row.item_id);
        const out = outById.get(row.movement_id);
        if (!out || !out.rider_id) return [];
        return [{ id: row.dispatch_line_id, movementId: out.id, out, product: item?.name ?? "Product", unit: item?.unit ?? "pieces", riderId: row.rider_id, riderName: riderById.get(row.rider_id) ?? "Rider", destination: row.destination ?? "No destination", sentAt: row.sent_at, returned: Number(row.returned), delivered: Number(row.delivered), cancelled: Number(row.cancelled), remaining: Number(row.remaining) }];
      }).sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt));
      setLines(nextLines); setRiders(riderRows.map((rider) => ({ id: rider.id, name: rider.name })));
      setRawDebugRows(balanceRows.map((row) => ({ lineId: row.dispatch_line_id, movementId: row.movement_id, rawOutRows: outRows.filter((movement) => movement.id === row.movement_id), rawReturnRows: otherRows.filter((movement) => movement.type === "return" && movement.source_movement_id === row.movement_id), rawDeliveryRows: rawDeliveryRows.filter((event) => event.dispatch_line_id === row.dispatch_line_id) })));
      setReturnedByLine((current) => Object.fromEntries(nextLines.map((line) => [line.id, current[line.id] ?? "0"])));
      setSelectedRider((current) => current || nextLines[0]?.riderId || "");
    } catch (cause) { setError(formatErrorDetails(cause)); setRefreshFailed(true); }
    finally { setLoading(false); }
  }, [supabase]);

  useEffect(() => { void refresh(); window.addEventListener("sj-inventory-updated", refresh); return () => window.removeEventListener("sj-inventory-updated", refresh); }, [refresh]);
  useEffect(() => { setDebugEnabled(new URLSearchParams(window.location.search).get("debug") === "1"); }, []);
  const balance = useCallback((line: DispatchLine) => ({ returned: line.returned, delivered: line.delivered, cancelled: line.cancelled, remaining: line.remaining }), []);
  const riderCards = riders.map((rider) => {
    const openLines = lines.filter((line) => line.riderId === rider.id && balance(line).remaining > 0);
    return { ...rider, openLines, outside: openLines.reduce((sum, line) => sum + balance(line).remaining, 0) };
  }).sort((a, b) => Number(b.outside > 0) - Number(a.outside > 0) || b.outside - a.outside || a.name.localeCompare(b.name));
  const selected = riderCards.find((rider) => rider.id === selectedRider);
  const selectedLines = selected?.openLines ?? [];
  const debugLines = debugEnabled ? rawDebugRows : [];

  async function settleDay() {
    if (!selected || !workspaceId || !selectedLines.length) return;
    const quantities = selectedLines.map((line) => {
      const current = balance(line).remaining;
      const value = Number(returnedByLine[line.id] ?? "0");
      return { line, current, returned: value, delivered: current - value };
    });
    if (quantities.some((row) => !Number.isInteger(row.returned) || row.returned < 0 || row.returned > row.current)) { setError("Enter a whole number between zero and the pieces still out."); return; }
    setSaving(true); setError(""); setMessage("");
    try {
      for (const { line, returned, delivered } of quantities) {
        const requestData = { workspaceId, dispatchLineId: line.id, returnQty: returned, deliveredDelta: delivered, correctsEventId: null, reason: null };
        const queued = await inventoryDb.settlements.where("workspaceId").equals(workspaceId).filter((row) => row.dispatchLineId === line.id && row.returnQty === returned && row.deliveredDelta === delivered && row.correctsEventId === null && row.reason === null && row.syncStatus !== "synced").first();
        if (!queued) await inventoryDb.settlements.add(createSettlementRequest(requestData));
      }
      if (navigator.onLine) {
        await requireActiveSession(supabase);
        const result = await syncPendingSettlements(supabase, workspaceId);
        if (result.failed) throw new Error(result.errors[0] ?? "Saved on this phone and waiting to upload.");
        setMessage(`${selected.name}'s day is settled.`);
        await refresh();
      } else setMessage("Saved on this phone. It will upload when you're back online.");
      window.dispatchEvent(new Event("sj-inventory-updated"));
    } catch (cause) { setError(formatErrorDetails(cause)); }
    finally { setSaving(false); }
  }

  return <div className="mx-auto max-w-4xl">
    <Link href="/" className="text-sm font-semibold text-primary">← Home</Link>
    <div className="mt-3"><p className="text-sm font-medium text-primary">Daily operations</p><h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-[30px]">Close day</h1><p className="mt-1.5 text-sm text-muted">Record what came back. The rest will be marked as delivered.</p></div>
    {refreshFailed && lines.length > 0 ? <StaleDataNotice onRetry={() => void refresh()} /> : error && <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {message && <p role="status" className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">{message}</p>}
    {debugEnabled && <details className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-slate-800"><summary className="cursor-pointer font-semibold">Developer balance diagnostics ({debugLines.length} dispatch lines)</summary><pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words">{JSON.stringify(debugLines, null, 2)}</pre></details>}
    {loading && !lines.length ? <p role="status" className="mt-6 flex items-center gap-2 text-sm text-muted"><LoaderCircle size={17} className="animate-spin" />Loading dispatches…</p> : <>
      {riderCards.length > 0 && <section aria-label="Choose a rider" className="mt-6 flex flex-wrap gap-3">{riderCards.map((rider) => <button key={rider.id} type="button" onClick={() => setSelectedRider(rider.id)} className={`flex min-h-14 items-center justify-between gap-4 rounded-xl border px-4 py-3 text-left ${selectedRider === rider.id ? "border-primary bg-blue-50" : "border-border bg-white"}`}><span className="flex items-center gap-3"><Truck size={18} className="text-primary" /><span className="font-semibold">{rider.name}</span></span><span className={`text-xs font-semibold ${rider.outside ? "text-amber-800" : "text-emerald-800"}`}>{rider.outside ? `${rider.outside} pieces outside` : "All settled"}</span></button>)}</section>}
      <section className="mt-5 rounded-2xl border border-border bg-white p-4 sm:p-5">
        {!selected || selected.outside === 0 ? <p className="py-4 text-center text-sm font-medium text-emerald-800">Nothing is outside with {selected?.name ?? "this rider"}. All settled.</p> : <>
          <h2 className="text-lg font-semibold">{selected.name}&apos;s open lines</h2>
          <div className="mt-4 flex justify-end"><button type="button" onClick={() => { setReturnedByLine((current) => ({ ...current, ...Object.fromEntries(selectedLines.map((line) => [line.id, "0"])) })); setMarkedAllDelivered(true); setMessage(`All ${selectedLines.length} ${selectedLines.length === 1 ? "line" : "lines"} set to delivered. Tap Settle to save.`); }} className="min-h-12 inline-flex items-center gap-2 rounded-xl border border-primary px-4 text-sm font-semibold text-primary hover:bg-blue-50">Mark all delivered</button></div>
          <div className="mt-2 divide-y divide-border">{selectedLines.map((line) => {
            const remaining = balance(line).remaining;
            const returned = Number(returnedByLine[line.id] ?? "0") || 0;
            return <div key={line.id} className="grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_13rem_8rem] sm:items-center">
              <div><p className="font-semibold">{line.product} · {line.destination} · Sent {formatTime(line.sentAt)} · {remaining} still out</p></div>
              <label className="text-sm font-medium">How many came back?<input aria-label={`How many came back? ${line.product}`} type="number" min="0" max={remaining} step="1" value={returnedByLine[line.id] ?? "0"} onChange={(event) => { setReturnedByLine((current) => ({ ...current, [line.id]: event.target.value })); setMarkedAllDelivered(false); }} className="mt-1 h-11 w-full rounded-lg border border-border bg-white px-3" /><span className="mt-1 block text-xs font-normal text-muted">The rest will be marked as delivered</span></label>
              <p className="text-sm font-medium">Delivered <span className="font-semibold">{Math.max(0, remaining - returned)} {line.unit}</span></p>
            </div>;
          })}</div>
          <div className="sticky bottom-0 z-20 -mx-4 mt-3 border-t border-border bg-white/95 p-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0"><button type="button" disabled={saving} onClick={() => void settleDay()} className={`inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-white disabled:opacity-50 ${markedAllDelivered ? "ring-4 ring-blue-200 shadow-lg" : ""}`}>{saving && <LoaderCircle size={17} className="animate-spin" />}{saving ? "Saving…" : <>Settle {selected.name}&apos;s day</>}</button></div>
        </>}
      </section>
    </>}
  </div>;
}
