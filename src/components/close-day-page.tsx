"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, LoaderCircle, Truck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { inventoryDb } from "@/lib/inventory-db";
import { requireActiveSession } from "@/lib/auth-session";
import { formatErrorDetails } from "@/lib/error-details";
import { settlementForLine } from "@/lib/dispatch-settlement";
import { createSettlementRequest, syncPendingSettlements } from "@/lib/settlement-sync";
import { StaleDataNotice } from "@/components/stale-data-notice";

type Movement = { id: string; workspace_id: string; item_id: string; user_id: string; type: "out" | "return" | "adjust"; qty: number; rider_id: string | null; run_id: string | null; source_movement_id: string | null; corrects_movement_id: string | null; note: string | null; destination: string | null; device_time: string | null; created_at: string };
type OutMovement = Omit<Movement, "type"> & { type: "out" };
type DispatchLine = { id: string; movementId: string; out: OutMovement; product: string; unit: string; riderId: string; riderName: string; destination: string; time: string; deliveredEvents: Array<{ id: string; qty_delta: number }>; addedAfterClose: boolean };
type LocalEdit = { returned: string; correcting: boolean; returnCorrection: string; deliveryCorrection: string; reason: string };

function formatTime(value: string) { const time = Date.parse(value); return Number.isFinite(time) ? new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(time) : "Time unavailable"; }

export function CloseDayPage() {
  const supabase = useMemo(() => createClient(), []);
  const [lines, setLines] = useState<DispatchLine[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [riders, setRiders] = useState<Array<{ id: string; name: string }>>([]);
  const [workspaceId, setWorkspaceId] = useState("");
  const [selectedRider, setSelectedRider] = useState("");
  const [edits, setEdits] = useState<Record<string, LocalEdit>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [message, setMessage] = useState("");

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
      if (!wid) { setLines([]); setRiders([]); setMovements([]); return; }
      const [lineRows, outRows, allMovements, deliveryRows, riderRows, itemRows] = await Promise.all([
        supabase.from("dispatch_run_lines").select("id,workspace_id,run_id,movement_id").eq("workspace_id", wid),
        supabase.from("movement_entry_times").select("id,workspace_id,item_id,user_id,type,qty,rider_id,run_id,source_movement_id,corrects_movement_id,note,destination,device_time,created_at").eq("workspace_id", wid).eq("type", "out"),
        supabase.from("movement_entry_times").select("id,workspace_id,item_id,user_id,type,qty,rider_id,run_id,source_movement_id,corrects_movement_id,note,destination,device_time,created_at").eq("workspace_id", wid).in("type", ["return", "adjust"]),
        supabase.from("dispatch_delivery_entry_times").select("id,dispatch_line_id,qty_delta,event_type,entry_time,rider_id,source_movement_id").eq("workspace_id", wid),
        supabase.from("riders").select("id,name").eq("workspace_id", wid).order("name"),
        supabase.from("items").select("id,name,unit").eq("workspace_id", wid),
      ]);
      for (const result of [lineRows, outRows, allMovements, deliveryRows, riderRows, itemRows]) if (result.error) throw result.error;
      const outById = new Map((outRows.data ?? []).map((row) => [row.id, row as OutMovement]));
      const itemById = new Map((itemRows.data ?? []).map((row) => [row.id, row]));
      const riderById = new Map((riderRows.data ?? []).map((row) => [row.id, row.name]));
      const deliveriesByLine = new Map<string, Array<{ id: string; qty_delta: number }>>();
      for (const event of deliveryRows.data ?? []) deliveriesByLine.set(event.dispatch_line_id, [...(deliveriesByLine.get(event.dispatch_line_id) ?? []), { id: event.id, qty_delta: Number(event.qty_delta) }]);
      const latestCloseByRiderDay = new Map<string, number>();
      for (const event of deliveryRows.data ?? []) {
        const key = `${event.rider_id}:${String(event.entry_time).slice(0, 10)}`;
        const time = Date.parse(event.entry_time);
        latestCloseByRiderDay.set(key, Math.max(latestCloseByRiderDay.get(key) ?? 0, time));
      }
      const allMovementsTyped = (allMovements.data ?? []).map((row) => ({ ...row, qty: Number(row.qty) })) as Movement[];
      const nextLines: DispatchLine[] = (lineRows.data ?? []).flatMap((line) => {
        const out = outById.get(line.movement_id);
        if (!out || out.type !== "out" || !out.rider_id) return [];
        const item = itemById.get(out.item_id);
        const outTime = Date.parse(out.device_time ?? out.created_at);
        const dayKey = `${out.rider_id}:${new Date(outTime).toISOString().slice(0, 10)}`;
        return [{ id: line.id, movementId: out.id, out, product: item?.name ?? "Product", unit: item?.unit ?? "units", riderId: out.rider_id, riderName: riderById.get(out.rider_id) ?? "Rider", destination: out.destination ?? "No destination", time: formatTime(out.device_time ?? out.created_at), deliveredEvents: deliveriesByLine.get(line.id) ?? [], addedAfterClose: (latestCloseByRiderDay.get(dayKey) ?? 0) < outTime && latestCloseByRiderDay.has(dayKey) }];
      }).sort((a, b) => a.riderName.localeCompare(b.riderName) || Date.parse(a.out.device_time ?? a.out.created_at) - Date.parse(b.out.device_time ?? b.out.created_at));
      setLines(nextLines); setMovements([...outRows.data as Movement[], ...allMovementsTyped]); setRiders((riderRows.data ?? []).map((rider) => ({ id: rider.id, name: rider.name })));
      setSelectedRider((current) => current || nextLines[0]?.riderId || "");
      setEdits((current) => Object.fromEntries(nextLines.map((line) => [line.id, current[line.id] ?? { returned: "0", correcting: false, returnCorrection: "0", deliveryCorrection: "", reason: "" }])));
    } catch (cause) { setError(formatErrorDetails(cause)); setRefreshFailed(true); }
    finally { setLoading(false); }
  }, [supabase]);

  useEffect(() => {
    void refresh();
    window.addEventListener("sj-inventory-updated", refresh);
    return () => window.removeEventListener("sj-inventory-updated", refresh);
  }, [refresh]);
  const lineBalance = useCallback((line: DispatchLine) => settlementForLine(line.out, line.id, movements, line.deliveredEvents.map((event) => ({ dispatchLineId: line.id, qtyDelta: event.qty_delta }))), [movements]);
  const riderCards = riders.map((rider) => {
    const riderLines = lines.filter((line) => line.riderId === rider.id);
    return { ...rider, open: riderLines.some((line) => !lineBalance(line).settled), count: riderLines.length };
  });
  const selectedLines = lines.filter((line) => line.riderId === selectedRider);

  function updateEdit(lineId: string, patch: Partial<LocalEdit>) {
    setEdits((current) => {
      const previous = current[lineId] ?? { returned: "0", correcting: false, returnCorrection: "0", deliveryCorrection: "", reason: "" };
      return { ...current, [lineId]: { ...previous, ...patch } };
    });
  }
  function markAllDelivered() { for (const line of selectedLines) updateEdit(line.id, { returned: "0" }); }

  async function saveLine(line: DispatchLine) {
    const edit = edits[line.id] ?? { returned: "0", correcting: false, returnCorrection: "0", deliveryCorrection: "", reason: "" };
    const current = lineBalance(line);
    const returnQty = edit.correcting ? Number(edit.returnCorrection) : Number(edit.returned);
    const deliveredDelta = edit.correcting ? Number(edit.deliveryCorrection || 0) : current.remaining - returnQty;
    const reason = edit.reason.trim();
    if (!Number.isInteger(returnQty) || (!edit.correcting && returnQty < 0) || Math.abs(returnQty) > (edit.correcting ? line.out.qty : current.remaining)) { setError("Returned quantity must be a whole number within the remaining quantity."); return; }
    if (edit.correcting && (!reason || (returnQty === 0 && deliveredDelta === 0))) { setError("Enter a reason and a returned or delivered correction."); return; }
    if (!edit.correcting && (!Number.isInteger(deliveredDelta) || deliveredDelta < 0)) { setError("Returned quantity cannot exceed what remains with this rider."); return; }
    setSaving(true); setError(""); setMessage("");
    try {
      const correctsEvent = edit.correcting ? [...line.deliveredEvents].reverse().find((event) => event.qty_delta > 0)?.id ?? null : null;
      const requestData = {
        workspaceId,
        dispatchLineId: line.id,
        returnQty,
        deliveredDelta,
        correctsEventId: correctsEvent,
        reason: edit.correcting ? reason : null,
      };
      const queued = await inventoryDb.settlements.where("workspaceId").equals(workspaceId)
        .filter((row) => row.dispatchLineId === line.id && row.returnQty === returnQty && row.deliveredDelta === deliveredDelta &&
          row.correctsEventId === correctsEvent && row.reason === requestData.reason && row.syncStatus !== "synced")
        .first();
      if (!queued) await inventoryDb.settlements.add(createSettlementRequest(requestData));
      window.dispatchEvent(new Event("sj-inventory-updated"));
      if (navigator.onLine) {
        await requireActiveSession(supabase);
        const result = await syncPendingSettlements(supabase, workspaceId);
        if (result.failed) throw new Error(result.errors[0] ?? "Settlement is saved on this phone and waiting to upload.");
        setMessage(`${line.product} settlement saved.`);
      } else {
        setMessage("Saved on this phone. It will upload when you're back online.");
      }
      updateEdit(line.id, { returned: "0", correcting: false, returnCorrection: "0", deliveryCorrection: "", reason: "" });
      if (navigator.onLine) await refresh();
      window.dispatchEvent(new Event("sj-inventory-updated"));
    } catch (cause) { setError(formatErrorDetails(cause)); }
    finally { setSaving(false); }
  }

  return <div className="mx-auto max-w-4xl">
    <Link href="/" className="text-sm font-semibold text-primary">← Home</Link>
    <div className="mt-3"><p className="text-sm font-medium text-primary">Daily operations</p><h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-[30px]">Close day</h1><p className="mt-1.5 text-sm text-muted">Record what each rider returned and confirm what was delivered.</p></div>
    {refreshFailed && lines.length > 0 ? <StaleDataNotice onRetry={() => void refresh()} /> : error && <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {message && <p role="status" className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">{message}</p>}
    {loading && !lines.length ? <p role="status" className="mt-6 flex items-center gap-2 text-sm text-muted"><LoaderCircle size={17} className="animate-spin" />Loading dispatches…</p> : !lines.length ? <div className="mt-6 rounded-2xl border border-border bg-white p-6 text-sm text-muted">No dispatch lines are available to settle.</div> : <>
      <section className="mt-6 grid gap-3 sm:grid-cols-2">{riderCards.map((rider) => <button key={rider.id} type="button" onClick={() => setSelectedRider(rider.id)} className={`flex min-h-16 items-center justify-between rounded-xl border p-4 text-left ${selectedRider === rider.id ? "border-primary bg-blue-50" : "border-border bg-white"}`}><span className="flex items-center gap-3"><Truck size={19} className="text-primary" /><span><span className="block font-semibold">{rider.name}</span><span className="text-xs text-muted">{rider.count} dispatch {rider.count === 1 ? "line" : "lines"}</span></span></span><span className={`rounded-full px-3 py-1 text-xs font-semibold ${rider.open ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}>{rider.open ? "Open" : "Settled"}</span></button>)}</section>
      <section className="mt-5 rounded-2xl border border-border bg-white p-4 sm:p-5"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">{riderCards.find((rider) => rider.id === selectedRider)?.name ?? "Rider"} dispatches</h2><button type="button" onClick={markAllDelivered} className="min-h-10 rounded-lg border border-primary px-3 text-sm font-semibold text-primary">Mark all delivered</button></div>
        <div className="mt-4 space-y-3">{selectedLines.map((line) => {
          const balance = lineBalance(line); const edit = edits[line.id] ?? { returned: "0", correcting: false, returnCorrection: "0", deliveryCorrection: "", reason: "" };
          const enteredReturn = Number(edit.returned) || 0; const calculatedDelivered = Math.max(0, balance.remaining - enteredReturn);
          return <article key={line.id} className="rounded-xl border border-border bg-slate-50 p-4"><div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold">{line.product} · {line.out.qty} {line.unit} out</h3><p className="mt-1 text-sm text-muted">{line.destination} · {line.time}</p>{line.addedAfterClose && <p className="mt-1 text-xs font-semibold text-amber-800">Added after close</p>}</div><span className="text-sm font-medium text-muted">With rider · {balance.remaining} {line.unit}</span></div>
            {!balance.settled ? <><div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="text-sm font-medium">Returned quantity<input aria-label={`Returned quantity for ${line.product}`} type="number" min="0" step="1" max={balance.remaining} value={edit.returned} onChange={(event) => updateEdit(line.id, { returned: event.target.value })} className="mt-1 h-11 w-full rounded-lg border border-border bg-white px-3" /></label><div className="rounded-lg bg-white p-3 text-sm"><span className="text-muted">Delivered · calculated</span><p className="mt-1 font-semibold">{calculatedDelivered} {line.unit}</p></div></div><button type="button" disabled={saving} onClick={() => void saveLine(line)} className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-white disabled:opacity-50"><Check size={16} />Save settlement</button></> : <div className="mt-3"><p className="text-sm font-medium text-emerald-800">Returned {balance.returned} · Delivered {balance.delivered} · Cancelled {balance.cancelled} {line.unit}</p><button type="button" onClick={() => updateEdit(line.id, { correcting: !edit.correcting })} className="mt-2 min-h-10 rounded-lg border border-border px-3 text-sm font-semibold text-primary">{edit.correcting ? "Cancel correction" : "Correct settlement"}</button>{edit.correcting && <div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-sm font-medium">Returned correction (+/−)<input aria-label={`Correction returned quantity for ${line.product}`} type="number" step="1" value={edit.returnCorrection} onChange={(event) => updateEdit(line.id, { returnCorrection: event.target.value })} className="mt-1 h-11 w-full rounded-lg border border-border bg-white px-3" /></label><label className="text-sm font-medium">Delivered correction (+/−)<input aria-label={`Delivered correction for ${line.product}`} type="number" step="1" value={edit.deliveryCorrection} onChange={(event) => updateEdit(line.id, { deliveryCorrection: event.target.value })} className="mt-1 h-11 w-full rounded-lg border border-border bg-white px-3" /></label><label className="text-sm font-medium sm:col-span-2">Reason<textarea value={edit.reason} onChange={(event) => updateEdit(line.id, { reason: event.target.value })} className="mt-1 min-h-20 w-full rounded-lg border border-border bg-white p-3" /></label><button type="button" disabled={saving} onClick={() => void saveLine(line)} className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-white disabled:opacity-50">Save correction</button></div>}</div>}
          </article>;
        })}</div>
      </section>
    </>}
  </div>;
}
