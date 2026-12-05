"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { AlertCircle, Check, LoaderCircle, Plus, Trash2, WifiOff } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { inventoryDb, type CachedClient, type CachedItem, type CachedRider, type LocalMovement } from "@/lib/inventory-db";
import { syncPendingMovements } from "@/lib/movement-sync";

type DispatchLine = { id: string; clientId: string; itemId: string; qty: string; amount: string; destination: string; reference: string };

function localDate() { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
function newLine(): DispatchLine { return { id: crypto.randomUUID(), clientId: "", itemId: "", qty: "", amount: "", destination: "", reference: "" }; }
function fmt(value: number) { return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value); }

export function DispatchPage() {
  const supabase = useMemo(() => createClient(), []);
  const [clients, setClients] = useState<CachedClient[]>([]);
  const [items, setItems] = useState<CachedItem[]>([]);
  const [riders, setRiders] = useState<CachedRider[]>([]);
  const [movements, setMovements] = useState<LocalMovement[]>([]);
  const [workspaceId, setWorkspaceId] = useState("");
  const [userId, setUserId] = useState("");
  const [mode, setMode] = useState<"out" | "return">("out");
  const [riderId, setRiderId] = useState("");
  const [addRiderOpen, setAddRiderOpen] = useState(false);
  const [newRiderName, setNewRiderName] = useState("");
  const [lines, setLines] = useState<DispatchLine[]>([newLine()]);
  const [returnMovementId, setReturnMovementId] = useState("");
  const [returnQty, setReturnQty] = useState("");
  const [date, setDate] = useState(localDate);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [online, setOnline] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    const storedWorkspace = await inventoryDb.settings.get("workspaceId");
    const storedUser = await inventoryDb.settings.get("userId");
    if (storedWorkspace && storedUser) {
      setWorkspaceId(storedWorkspace.value); setUserId(storedUser.value);
      setClients(await inventoryDb.clients.where("workspaceId").equals(storedWorkspace.value).toArray());
      setItems(await inventoryDb.items.where("workspaceId").equals(storedWorkspace.value).toArray());
      setRiders((await inventoryDb.riders.where("workspaceId").equals(storedWorkspace.value).toArray()).filter((r) => r.active));
      setMovements(await inventoryDb.movements.where("workspaceId").equals(storedWorkspace.value).toArray());
    }
    if (navigator.onLine) {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user) {
        const member = await supabase.from("members").select("workspace_id").eq("user_id", session.user.id).limit(1).maybeSingle();
        if (member.error) throw member.error;
        if (member.data) {
          const wid = member.data.workspace_id as string;
          const interrupted = await inventoryDb.movements.where("workspaceId").equals(wid)
            .filter((movement) => movement.syncStatus === "syncing").toArray();
          for (const movement of interrupted) await inventoryDb.movements.update(movement.id, { syncStatus: "pending" });
          const syncResult = await syncPendingMovements(supabase, { workspaceId: wid, userId: session.user.id }, () => {});
          const [cr, ir, lr, rr, mr] = await Promise.all([
            supabase.from("clients").select("id,workspace_id,name").eq("workspace_id", wid).order("name"),
            supabase.from("items").select("id,workspace_id,client_id,name,sku,unit,reorder_level").eq("workspace_id", wid).order("name"),
            supabase.from("stock_levels").select("item_id,on_hand").eq("workspace_id", wid),
            supabase.from("riders").select("id,workspace_id,name,active").eq("workspace_id", wid).eq("active", true).order("name"),
            supabase.from("movements").select("id,workspace_id,item_id,user_id,type,qty,reference,destination,note,created_at,device_time,rider_id,run_id,amount_naira,source_movement_id").eq("workspace_id", wid),
          ]);
          for (const result of [cr, ir, lr, rr, mr]) if (result.error) throw result.error;
          const levelMap = new Map((lr.data ?? []).map((x) => [x.item_id, Number(x.on_hand)]));
          const cc = (cr.data ?? []).map((x) => ({ id: x.id, workspaceId: x.workspace_id, name: x.name }));
          const ii = (ir.data ?? []).map((x) => ({ id: x.id, workspaceId: x.workspace_id, clientId: x.client_id, name: x.name, sku: x.sku, unit: x.unit, reorderLevel: Number(x.reorder_level), onHand: levelMap.get(x.id) ?? 0 }));
          const rriders = (rr.data ?? []).map((x) => ({ id: x.id, workspaceId: x.workspace_id, name: x.name, active: x.active }));
          const mm: LocalMovement[] = (mr.data ?? []).map((x) => ({ id: x.id, workspaceId: x.workspace_id, itemId: x.item_id, userId: x.user_id, type: x.type, qty: Number(x.qty), riderId: x.rider_id, runId: x.run_id, amountNaira: x.amount_naira === null ? null : Number(x.amount_naira), sourceMovementId: x.source_movement_id, reference: x.reference, destination: x.destination, note: x.note, createdAt: x.created_at, deviceTime: x.device_time ?? x.created_at, syncStatus: "synced", includedInBase: true }));
          const queued = await inventoryDb.movements.where("workspaceId").equals(wid).filter((movement) => movement.syncStatus !== "synced").toArray();
          const mergedMovements = [...mm, ...queued.filter((local) => !mm.some((remote) => remote.id === local.id))];
          await inventoryDb.transaction("rw", inventoryDb.clients, inventoryDb.items, inventoryDb.riders, inventoryDb.movements, async () => {
            await inventoryDb.clients.where("workspaceId").equals(wid).delete(); await inventoryDb.items.where("workspaceId").equals(wid).delete(); await inventoryDb.riders.where("workspaceId").equals(wid).delete();
            await inventoryDb.clients.bulkPut(cc); await inventoryDb.items.bulkPut(ii); await inventoryDb.riders.bulkPut(rriders);
            await inventoryDb.movements.bulkPut(mm);
          });
          setWorkspaceId(wid); setUserId(session.user.id); setClients(cc); setItems(ii); setRiders(rriders); setMovements(mergedMovements);
          await inventoryDb.settings.bulkPut([{ key: "workspaceId", value: wid }, { key: "userId", value: session.user.id }]);
          setError(syncResult.errors.length ? `Saved dispatches are waiting to sync: ${syncResult.errors[0]}` : "");
        }
      }
    }
    setOnline(navigator.onLine); setLoading(false);
  }, [supabase]);

  useEffect(() => { void refresh().catch(() => { setError("Could not refresh the workspace. Saved data on this device is still available."); setLoading(false); }); const onOnline = () => void refresh(); const onOffline = () => setOnline(false); window.addEventListener("online", onOnline); window.addEventListener("offline", onOffline); return () => { window.removeEventListener("online", onOnline); window.removeEventListener("offline", onOffline); }; }, [refresh]);

  const balanceFor = (movement: LocalMovement) => movement.qty - movements
    .filter((ret) => ret.type === "return" && ret.riderId === riderId && ret.sourceMovementId === movement.id)
    .reduce((sum, ret) => sum + ret.qty, 0);
  const outstanding = movements.filter((m) => m.type === "out" && m.syncStatus === "synced" && m.riderId === riderId && balanceFor(m) > 0);
  const waitingOutSync = movements.some((m) => m.type === "out" && m.riderId === riderId && m.syncStatus !== "synced");
  const selectedOut = movements.find((m) => m.id === returnMovementId);
  const selectedOutItem = selectedOut && items.find((item) => item.id === selectedOut.itemId);
  const returnRemaining = selectedOut ? balanceFor(selectedOut) : 0;
  const hasUnconfirmedMovements = movements.some((movement) =>
    (movement.type === "out" || movement.type === "return") && movement.syncStatus !== "synced");
  const destinations = [...new Set(movements.map((m) => m.destination).filter((x): x is string => Boolean(x)))];

  function changeLine(id: string, field: keyof DispatchLine, value: string) { setLines((current) => current.map((line) => line.id === id ? { ...line, [field]: value, ...(field === "clientId" ? { itemId: "" } : {}) } : line)); }
  async function retrySync() {
    if (!navigator.onLine || !workspaceId || !userId) return;
    setSaving(true); setError(""); setMessage("");
    try {
      const result = await syncPendingMovements(supabase, { workspaceId, userId }, () => {});
      if (result.failed) {
        setError(`Dispatches remain saved on this device but not in the workspace. Sync error: ${result.errors[0]}`);
      } else {
        setMessage("Pending dispatches and returns synced to the workspace.");
        await refresh();
        window.dispatchEvent(new Event("sj-inventory-updated"));
      }
    } catch (syncError) {
      setError(`Could not retry sync. ${syncError instanceof Error ? syncError.message : "Check the connection and try again."}`);
    } finally { setSaving(false); }
  }
  function validateOut() {
    if (!riderId) return "Choose the rider taking these goods.";
    if (!date) return "Choose a dispatch date.";
    for (const line of lines) {
      const qty = Number(line.qty); const amount = Number(line.amount); const item = items.find((i) => i.id === line.itemId);
      if (!line.clientId || !item) return "Choose a client and one of that client’s products for every line.";
      if (!Number.isInteger(qty) || qty <= 0) return "Enter a whole quantity greater than zero for every line.";
      if (line.amount.trim() === "" || !Number.isFinite(amount) || amount < 0) return "Enter the amount in naira for every dispatch line.";
      const overlay = movements.filter((m) => m.itemId === item.id && m.syncStatus !== "synced").reduce((sum, m) => sum + (m.type === "in" || m.type === "return" ? m.qty : m.type === "out" ? -m.qty : m.qty), 0);
      const alreadyInForm = lines.filter((other) => other.itemId === item.id).reduce((sum, other) => sum + (Number(other.qty) || 0), 0);
      if (alreadyInForm > item.onHand + overlay) return `Only ${fmt(item.onHand + overlay)} ${item.unit} on hand for ${item.name}; reduce the combined lines.`;
    }
    return "";
  }

  async function saveOut(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const issue = validateOut(); if (issue) { setError(issue); return; }
    setSaving(true); setError(""); setMessage("");
    const runId = crypto.randomUUID(); const createdAt = new Date(`${date}T12:00:00`).toISOString(); const deviceTime = new Date().toISOString();
    const records: LocalMovement[] = lines.map((line) => ({ id: crypto.randomUUID(), workspaceId, itemId: line.itemId, userId, type: "out", qty: Number(line.qty), riderId, runId, amountNaira: Number(line.amount), reference: line.reference.trim() || null, destination: line.destination.trim() || null, note: null, createdAt, deviceTime, syncStatus: "pending", includedInBase: false }));
    let savedLocally = false;
    try {
      await inventoryDb.transaction("rw", inventoryDb.movements, async () => {
        await inventoryDb.movements.bulkAdd(records);
      });
      savedLocally = true;
      setLines([newLine()]);
      if (!navigator.onLine) {
        setMovements((prev) => [...records, ...prev]);
        setMessage(`Dispatch saved on this device for ${riders.find((r) => r.id === riderId)?.name ?? "the rider"}. It will sync when you reconnect.`);
        window.dispatchEvent(new Event("sj-inventory-updated"));
        return;
      }

      const result = await syncPendingMovements(supabase, { workspaceId, userId }, () => {});
      const savedRecords = (await inventoryDb.movements.bulkGet(records.map((record) => record.id)))
        .filter((record): record is LocalMovement => Boolean(record));
      setMovements((current) => [...savedRecords, ...current.filter((movement) => !records.some((record) => record.id === movement.id))]);
      setItems(await inventoryDb.items.where("workspaceId").equals(workspaceId).toArray());
      const failedRecords = savedRecords.filter((record) => record.syncStatus !== "synced");
      if (failedRecords.length) {
        const detail = failedRecords.find((record) => record.syncError)?.syncError ?? result.errors[0] ?? "The workspace did not confirm the save.";
        setError(`Dispatch is saved on this device but not in the workspace yet. Sync error: ${detail}`);
      } else {
        setMessage(`Dispatch for ${riders.find((r) => r.id === riderId)?.name ?? "the rider"} synced to the workspace.`);
      }
      window.dispatchEvent(new Event("sj-inventory-updated"));
    } catch (saveError) {
      setError(savedLocally
        ? `Dispatch is saved on this device but not in the workspace yet. ${saveError instanceof Error ? saveError.message : "Sync failed."}`
        : `Dispatch was not saved. ${saveError instanceof Error ? saveError.message : "Could not save it on this device."}`);
    }
    finally { setSaving(false); }
  }

  async function saveReturn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const qty = Number(returnQty);
    if (!riderId) { setError("Choose the rider returning these goods."); return; }
    if (!selectedOut || !selectedOutItem) { setError("Choose one of this rider’s outstanding dispatch lines."); return; }
    if (selectedOut.syncStatus !== "synced") { setError("This dispatch is not confirmed in the workspace yet. Sync the dispatch before recording its return."); return; }
    if (!Number.isInteger(qty) || qty <= 0 || qty > returnRemaining) { setError(`Enter a whole quantity from 1 to ${returnRemaining} ${selectedOutItem.unit}.`); return; }
    setSaving(true); setError(""); setMessage("");
    const record: LocalMovement = { id: crypto.randomUUID(), workspaceId, itemId: selectedOut.itemId, userId, type: "return", qty, riderId, runId: selectedOut.runId ?? null, amountNaira: null, sourceMovementId: selectedOut.id, reference: null, destination: null, note: null, createdAt: new Date(`${date}T12:00:00`).toISOString(), deviceTime: new Date().toISOString(), syncStatus: "pending", includedInBase: false };
    let savedLocally = false;
    try {
      if (navigator.onLine) {
        const { data: source, error: sourceError } = await supabase.from("movements")
          .select("id,type,item_id,rider_id")
          .eq("workspace_id", workspaceId)
          .eq("id", selectedOut.id)
          .maybeSingle();
        if (sourceError) throw sourceError;
        if (!source || source.type !== "out" || source.item_id !== selectedOut.itemId || source.rider_id !== riderId) {
          throw new Error("The selected dispatch is not present in the workspace for this rider and item.");
        }
      }
      await inventoryDb.movements.add(record); setMovements((prev) => [record, ...prev]);
      savedLocally = true;
      if (navigator.onLine) {
        const result = await syncPendingMovements(supabase, { workspaceId, userId }, () => {});
        const savedRecord = await inventoryDb.movements.get(record.id);
        if (savedRecord) setMovements((prev) => prev.map((movement) => movement.id === record.id ? savedRecord : movement));
        setItems(await inventoryDb.items.where("workspaceId").equals(workspaceId).toArray());
        if (!savedRecord || savedRecord.syncStatus !== "synced") {
          const detail = savedRecord?.syncError ?? result.errors[0] ?? "The workspace did not confirm the save.";
          setError(`Return is saved on this device but not in the workspace yet. Sync error: ${detail}`);
        } else {
          setMessage(`Return of ${qty} ${selectedOutItem.unit} synced to the workspace.`);
        }
      } else {
        setMessage(`Return of ${qty} ${selectedOutItem.unit} is saved on this device and will sync when you reconnect.`);
      }
      setReturnQty(""); setReturnMovementId("");
      window.dispatchEvent(new Event("sj-inventory-updated"));
    } catch (saveError) {
      setError(savedLocally
        ? `Return is saved on this device but not in the workspace yet. ${saveError instanceof Error ? saveError.message : "Sync failed."}`
        : `Return was not saved. ${saveError instanceof Error ? saveError.message : "Could not confirm its dispatch."}`);
    }
    finally { setSaving(false); }
  }

  async function addRiderInline(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!navigator.onLine) { setError("Connect to the internet to add a rider."); return; }
    if (!workspaceId || !newRiderName.trim()) { setError("Enter the rider’s name."); return; }
    setSaving(true); setError("");
    try {
      const { data, error: insertError } = await supabase.from("riders").insert({ workspace_id: workspaceId, name: newRiderName.trim(), active: true }).select("id,workspace_id,name,active").single();
      if (insertError) throw insertError;
      const rider: CachedRider = { id: data.id, workspaceId: data.workspace_id, name: data.name, active: data.active };
      await inventoryDb.riders.put(rider); setRiders((prev) => [...prev, rider].sort((a, b) => a.name.localeCompare(b.name))); setRiderId(rider.id);
      setNewRiderName(""); setAddRiderOpen(false); setMessage(`${rider.name} added and selected.`);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not add this rider."); }
    finally { setSaving(false); }
  }

  return <div className="mx-auto max-w-5xl">
    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end"><div><p className="text-sm font-medium text-primary">Daily operations</p><h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-[30px]">Dispatch</h1><p className="mt-1.5 text-sm text-muted">Record goods taken by riders and what they bring back.</p></div><div className="rounded-full border border-border bg-white px-3 py-2 text-xs text-muted">{online ? "Sync enabled" : "Offline · saves on this device"}</div></div>
    {error && <div role="alert" className="mt-5 flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-error sm:flex-row sm:items-center sm:justify-between"><p className="flex items-start gap-2"><AlertCircle size={17} className="mt-0.5 shrink-0" />{error}</p>{hasUnconfirmedMovements && <button type="button" onClick={() => void retrySync()} disabled={!online || saving} className="min-h-10 shrink-0 rounded-lg border border-red-300 px-3 text-sm font-semibold disabled:opacity-50">{saving ? "Retrying…" : "Retry sync"}</button>}</div>}{message && <p role="status" className="mt-5 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-primary-dark">{message}</p>}{!online && <p className="mt-4 flex items-center gap-2 text-sm text-amber-800"><WifiOff size={16} />New movements save on this device and sync when reconnected.</p>}
    {loading ? <div className="mt-6 animate-pulse rounded-2xl border border-border bg-white p-8 text-sm text-muted">Loading dispatch form…</div> : <>
      <div className="mt-6 grid grid-cols-2 gap-2 sm:max-w-lg"><button type="button" aria-pressed={mode === "out"} onClick={() => { setMode("out"); setError(""); setMessage(""); }} className={`min-h-12 rounded-xl border px-4 text-sm font-semibold ${mode === "out" ? "border-slate-700 bg-slate-700 text-white" : "border-border bg-white text-slate-700"}`}>Out to rider</button><button type="button" aria-pressed={mode === "return"} onClick={() => { setMode("return"); setError(""); setMessage(""); }} className={`min-h-12 rounded-xl border px-4 text-sm font-semibold ${mode === "return" ? "border-primary-dark bg-white text-primary-dark ring-1 ring-primary-dark" : "border-border bg-white text-slate-700"}`}>Return</button></div>
      <form onSubmit={mode === "out" ? saveOut : saveReturn} className="mt-4 space-y-5 rounded-2xl border border-border bg-white p-4 shadow-[0_2px_12px_rgba(30,64,175,0.05)] sm:p-6">
        <div className="grid gap-4 sm:grid-cols-2"><div><div className="mb-2 flex items-center justify-between gap-2"><label htmlFor="dispatch-rider" className="block text-sm font-semibold">Rider <span className="text-error">*</span></label><button type="button" onClick={() => { setAddRiderOpen((open) => !open); setError(""); }} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-primary hover:bg-surface"><Plus size={16} />Add rider</button></div><select id="dispatch-rider" value={riderId} onChange={(e) => { setRiderId(e.target.value); setReturnMovementId(""); }} required className="h-12 w-full rounded-xl border border-border bg-white px-3"><option value="">Choose rider</option>{riders.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>{addRiderOpen && <form onSubmit={addRiderInline} className="mt-2 flex gap-2"><label htmlFor="dispatch-new-rider" className="sr-only">New rider name</label><input id="dispatch-new-rider" autoFocus value={newRiderName} onChange={(e) => setNewRiderName(e.target.value)} placeholder="Rider name" className="h-11 min-w-0 flex-1 rounded-lg border border-border px-3 text-sm" /><button type="submit" disabled={saving || !online} className="min-h-11 rounded-lg bg-primary px-3 text-xs font-semibold text-white disabled:opacity-50">Save</button></form>}{!online && addRiderOpen && <p className="mt-1 text-xs text-error">Connect to add riders.</p>}</div><div><label htmlFor="dispatch-date" className="mb-2 block text-sm font-semibold">Date</label><input id="dispatch-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required className="h-12 w-full rounded-xl border border-border px-3" /></div></div>
        {mode === "out" ? <>
          <div className="space-y-4">{lines.map((line, index) => { const clientItems = items.filter((item) => item.clientId === line.clientId); const item = items.find((x) => x.id === line.itemId); const overlay = item ? movements.filter((m) => m.itemId === item.id && m.syncStatus !== "synced").reduce((sum, m) => sum + (m.type === "in" || m.type === "return" ? m.qty : m.type === "out" ? -m.qty : m.qty), 0) : 0; return <section key={line.id} className="rounded-xl border border-border bg-slate-50 p-4"><div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold text-foreground">Product line {index + 1}</h2>{lines.length > 1 && <button type="button" aria-label={`Remove line ${index + 1}`} onClick={() => setLines((prev) => prev.filter((x) => x.id !== line.id))} className="flex size-11 items-center justify-center rounded-lg text-muted hover:bg-white hover:text-error"><Trash2 size={17} /></button>}</div><div className="grid gap-3 sm:grid-cols-2"><div><label className="mb-1.5 block text-xs font-semibold">Client</label><select value={line.clientId} onChange={(e) => changeLine(line.id, "clientId", e.target.value)} required className="h-12 w-full rounded-xl border border-border bg-white px-3"><option value="">Choose client</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div><div><label className="mb-1.5 block text-xs font-semibold">Product</label><select value={line.itemId} onChange={(e) => changeLine(line.id, "itemId", e.target.value)} required disabled={!line.clientId} className="h-12 w-full rounded-xl border border-border bg-white px-3"><option value="">Choose product</option>{clientItems.map((i) => <option key={i.id} value={i.id}>{i.name} · {i.onHand} {i.unit}</option>)}</select>{item && <p className="mt-1 text-xs text-muted">{fmt(item.onHand + overlay)} {item.unit} on hand</p>}</div><div><label className="mb-1.5 block text-xs font-semibold">Quantity going out</label><input type="number" min="1" step="1" inputMode="numeric" value={line.qty} onChange={(e) => changeLine(line.id, "qty", e.target.value)} required className="h-12 w-full rounded-xl border border-border bg-white px-3" /></div><div><label className="mb-1.5 block text-xs font-semibold">Amount (₦) · enter manually</label><input type="number" min="0" step="0.01" inputMode="decimal" value={line.amount} onChange={(e) => changeLine(line.id, "amount", e.target.value)} required className="h-12 w-full rounded-xl border border-border bg-white px-3" /></div><div><label className="mb-1.5 block text-xs font-semibold">Where it is going</label><input list={`dest-${line.id}`} value={line.destination} onChange={(e) => changeLine(line.id, "destination", e.target.value)} placeholder="Destination or recipient" className="h-12 w-full rounded-xl border border-border bg-white px-3" /><datalist id={`dest-${line.id}`}>{destinations.map((d) => <option key={d} value={d} />)}</datalist></div><div><label className="mb-1.5 block text-xs font-semibold">Waybill / reference · optional</label><input value={line.reference} onChange={(e) => changeLine(line.id, "reference", e.target.value)} className="h-12 w-full rounded-xl border border-border bg-white px-3" /></div></div></section>; })}</div>
          <button type="button" onClick={() => setLines((prev) => [...prev, newLine()])} className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-border px-4 text-sm font-semibold text-primary hover:bg-surface"><Plus size={17} /> Add product line</button>
          <div className="rounded-xl bg-surface px-4 py-3 text-sm"><p className="font-semibold text-primary-dark">Run totals (entered amounts)</p>{lines.map((l) => { const item = items.find((i) => i.id === l.itemId); return item ? <p key={l.id} className="mt-1 text-muted">{item.name}: {l.qty || 0} {item.unit} · ₦{Number(l.amount || 0).toLocaleString()}</p> : null; })}<p className="mt-2 font-semibold text-foreground">Total: ₦{lines.reduce((sum, l) => sum + (Number(l.amount) || 0), 0).toLocaleString()}</p></div>
        </> : <><div><label htmlFor="outstanding-item" className="mb-2 block text-sm font-semibold">Outstanding item from this rider</label><select id="outstanding-item" value={returnMovementId} onChange={(e) => setReturnMovementId(e.target.value)} required className="h-12 w-full rounded-xl border border-border bg-white px-3"><option value="">Choose what the rider is returning</option>{outstanding.map((m) => { const item = items.find((i) => i.id === m.itemId); return <option key={m.id} value={m.id}>{item?.name ?? "Item"} · {balanceFor(m)} {item?.unit ?? "units"} still out · {m.destination ?? "No destination"}</option>; })}</select>{outstanding.length === 0 && riderId && <p className="mt-2 text-sm text-muted">{waitingOutSync ? "This rider’s dispatch is waiting to sync. A return can be recorded after the dispatch is confirmed in the workspace." : "This rider has no outstanding dispatches to return."}</p>}</div>{selectedOut && selectedOutItem && <div className="rounded-xl border border-border bg-surface p-4"><p className="text-sm font-semibold">{selectedOutItem.name} · {returnRemaining} {selectedOutItem.unit} still with rider</p><label htmlFor="return-qty" className="mb-2 mt-3 block text-sm font-semibold">Quantity returned</label><input id="return-qty" type="number" min="1" max={returnRemaining} step="1" inputMode="numeric" value={returnQty} onChange={(e) => setReturnQty(e.target.value)} required className="h-12 w-full rounded-xl border border-border bg-white px-3" /></div>}</>}
        <button type="submit" disabled={saving || loading || !workspaceId || !riderId} className={`flex min-h-[54px] w-full items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold text-white disabled:bg-slate-300 sm:w-auto sm:min-w-64 ${mode === "out" ? "bg-slate-700 hover:bg-slate-800" : "bg-primary-dark hover:bg-primary"}`}>{saving ? <LoaderCircle size={18} className="animate-spin" /> : <Check size={18} />}{saving ? "Saving…" : mode === "out" ? "Save dispatch" : "Save return"}</button>
      </form>
      <p className="mt-4 text-center text-xs text-muted">Dispatch is saved on this device first and syncs when connected.</p>
    </>}
  </div>;
}
