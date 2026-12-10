"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, LoaderCircle, Plus, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { inventoryDb, type CachedClient, type CachedItem, type CachedRider, type LocalMovement } from "@/lib/inventory-db";
import { syncPendingMovements } from "@/lib/movement-sync";
import { ActionFeedback, type FeedbackKind } from "@/components/action-feedback";
import { playActionFeedback } from "@/lib/action-feedback";
import { returnMatchesSourceRider } from "@/lib/dispatch-validation";
import { formatErrorDetails } from "@/lib/error-details";
import { redirectToSignIn, requireActiveSession } from "@/lib/auth-session";
import { fetchAllPages } from "@/lib/supabase-pagination";

type DispatchLine = { id: string; clientId: string; itemId: string; qty: string; amount: string; destination: string; reference: string };

function localDate() { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
function newLine(): DispatchLine { return { id: crypto.randomUUID(), clientId: "", itemId: "", qty: "", amount: "", destination: "", reference: "" }; }
function fmt(value: number) { return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value); }
function movementTime(movement: LocalMovement) {
  const timestamp = Date.parse(movement.deviceTime || movement.createdAt);
  return Number.isFinite(timestamp) ? new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(timestamp) : "Time unavailable";
}
function parseAmount(value: string) { return Number(value.replace(/,/g, "")); }
function formatAmount(value: string) {
  const digits = value.replace(/,/g, "").replace(/[^\d.]/g, "");
  const [whole, ...fractions] = digits.split(".");
  const grouped = whole ? new Intl.NumberFormat("en-NG", { maximumFractionDigits: 0 }).format(Number(whole)) : "";
  return fractions.length ? `${grouped}.${fractions.join("").slice(0, 2)}` : grouped;
}

export function DispatchPage() {
  const supabase = useMemo(() => createClient(), []);
  const [clients, setClients] = useState<CachedClient[]>([]);
  const [items, setItems] = useState<CachedItem[]>([]);
  const [riders, setRiders] = useState<CachedRider[]>([]);
  const [movements, setMovements] = useState<LocalMovement[]>([]);
  const [balancesByMovement, setBalancesByMovement] = useState<Record<string, number>>({});
  const [workspaceId, setWorkspaceId] = useState("");
  const [userId, setUserId] = useState("");
  const [mode, setMode] = useState<"out" | "return">("out");
  const [riderId, setRiderId] = useState("");
  const [lines, setLines] = useState<DispatchLine[]>([newLine()]);
  const [returnMovementId, setReturnMovementId] = useState("");
  const [returnQty, setReturnQty] = useState("");
  const [date, setDate] = useState(localDate);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [errorDetail, setErrorDetail] = useState("");
  const [errorFieldId, setErrorFieldId] = useState<string | undefined>();
  const [message, setMessage] = useState("");
  const [messageKind, setMessageKind] = useState<FeedbackKind>("success");
  const [startAnotherAvailable, setStartAnotherAvailable] = useState(false);

  const dismissError = useCallback(() => { setError(""); setErrorDetail(""); setErrorFieldId(undefined); }, []);
  const dismissMessage = useCallback(() => setMessage(""), []);
  function showError(text: string, options: { details?: string; fieldId?: string } = {}) {
    setError(text); setErrorDetail(options.details ?? ""); setErrorFieldId(options.fieldId);
    setMessage("");
  }
  function showSaved(text: string, onThisDevice = false) {
    setError(""); setErrorDetail(""); setErrorFieldId(undefined);
    setMessageKind(onThisDevice ? "offline" : "success"); setMessage(text); playActionFeedback();
  }

  const refresh = useCallback(async () => {
    const activeSession = navigator.onLine ? await requireActiveSession(supabase) : null;
    const storedWorkspace = await inventoryDb.settings.get("workspaceId");
    const storedUser = await inventoryDb.settings.get("userId");
    if (storedWorkspace && storedUser) {
      setWorkspaceId(storedWorkspace.value); setUserId(storedUser.value);
      setClients(await inventoryDb.clients.where("workspaceId").equals(storedWorkspace.value).toArray());
      setItems(await inventoryDb.items.where("workspaceId").equals(storedWorkspace.value).toArray());
      setRiders((await inventoryDb.riders.where("workspaceId").equals(storedWorkspace.value).toArray()).filter((r) => r.active));
      setMovements(await inventoryDb.movements.where("workspaceId").equals(storedWorkspace.value).toArray());
    }
    if (navigator.onLine && activeSession) {
      const session = activeSession;
      if (session.user) {
        const member = await supabase.from("members").select("workspace_id").eq("user_id", session.user.id).limit(1).maybeSingle();
        if (member.error) throw member.error;
        if (member.data) {
          const wid = member.data.workspace_id as string;
          const interrupted = await inventoryDb.movements.where("workspaceId").equals(wid)
            .filter((movement) => movement.syncStatus === "syncing").toArray();
          for (const movement of interrupted) await inventoryDb.movements.update(movement.id, { syncStatus: "pending" });
          const syncResult = await syncPendingMovements(supabase, { workspaceId: wid, userId: session.user.id }, () => {});
          const [clients, itemRows, levelRows, riderRows, movementRows, balances] = await Promise.all([
            fetchAllPages(supabase.from("clients").select("id,workspace_id,name").eq("workspace_id", wid).order("name").order("id")),
            fetchAllPages(supabase.from("items").select("id,workspace_id,client_id,name,sku,unit,reorder_level").eq("workspace_id", wid).order("name").order("id")),
            fetchAllPages(supabase.from("stock_levels").select("item_id,on_hand").eq("workspace_id", wid).order("item_id")),
            fetchAllPages(supabase.from("riders").select("id,workspace_id,name,active").eq("workspace_id", wid).eq("active", true).order("name").order("id")),
            fetchAllPages(supabase.from("movements").select("id,workspace_id,item_id,user_id,type,qty,reference,destination,note,created_at,device_time,rider_id,run_id,amount_naira,source_movement_id,corrects_movement_id,cancels_dispatch").eq("workspace_id", wid).order("id")),
            fetchAllPages(supabase.from("dispatch_line_balances").select("movement_id,remaining").eq("workspace_id", wid).order("movement_id")),
          ]);
          const levelMap = new Map(levelRows.map((x) => [x.item_id, Number(x.on_hand)]));
          const cc = clients.map((x) => ({ id: x.id, workspaceId: x.workspace_id, name: x.name }));
          const ii = itemRows.map((x) => ({ id: x.id, workspaceId: x.workspace_id, clientId: x.client_id, name: x.name, sku: x.sku, unit: x.unit, reorderLevel: Number(x.reorder_level), onHand: levelMap.get(x.id) ?? 0 }));
          const rriders = riderRows.map((x) => ({ id: x.id, workspaceId: x.workspace_id, name: x.name, active: x.active }));
          const deliveredBySource = new Map<string, number>();
          for (const row of balances) deliveredBySource.set(row.movement_id, 0);
          const mm: LocalMovement[] = movementRows.map((x) => ({ id: x.id, workspaceId: x.workspace_id, itemId: x.item_id, userId: x.user_id, type: x.type, qty: Number(x.qty), riderId: x.rider_id, runId: x.run_id, amountNaira: x.amount_naira === null ? null : Number(x.amount_naira), sourceMovementId: x.source_movement_id, correctsMovementId: x.corrects_movement_id, cancelsDispatch: x.cancels_dispatch, deliveredQty: deliveredBySource.get(x.id) ?? 0, reference: x.reference, destination: x.destination, note: x.note, createdAt: x.created_at, deviceTime: x.device_time ?? x.created_at, syncStatus: "synced", includedInBase: true }));
          const queued = await inventoryDb.movements.where("workspaceId").equals(wid).filter((movement) => movement.syncStatus !== "synced").toArray();
          const mergedMovements = [...mm, ...queued.filter((local) => !mm.some((remote) => remote.id === local.id))];
          await inventoryDb.transaction("rw", inventoryDb.clients, inventoryDb.items, inventoryDb.riders, inventoryDb.movements, async () => {
            await inventoryDb.clients.where("workspaceId").equals(wid).delete(); await inventoryDb.items.where("workspaceId").equals(wid).delete(); await inventoryDb.riders.where("workspaceId").equals(wid).delete();
            await inventoryDb.clients.bulkPut(cc); await inventoryDb.items.bulkPut(ii); await inventoryDb.riders.bulkPut(rriders);
            await inventoryDb.movements.bulkPut(mm);
          });
          setWorkspaceId(wid); setUserId(session.user.id); setClients(cc); setItems(ii); setRiders(rriders); setMovements(mergedMovements);
          setBalancesByMovement(Object.fromEntries(balances.map((row) => [row.movement_id, Number(row.remaining)])));
          await inventoryDb.settings.bulkPut([{ key: "workspaceId", value: wid }, { key: "userId", value: session.user.id }]);
          if (syncResult.errors.length) showError("Couldn't upload, tap to try again.", { details: syncResult.errors[0] });
        }
      }
    }
    setLoading(false);
  }, [supabase]);

  useEffect(() => { void refresh().catch((error) => { if (redirectToSignIn(error)) { setClients([]); setItems([]); setRiders([]); setMovements([]); setWorkspaceId(""); showError("Please sign in again.", { details: formatErrorDetails(error) }); } else showError("Couldn't load your latest data. Saved data on this phone is still available.", { details: formatErrorDetails(error) }); setLoading(false); }); const onOnline = () => void refresh().catch((error) => { if (redirectToSignIn(error)) { setClients([]); setItems([]); setRiders([]); setMovements([]); setWorkspaceId(""); showError("Please sign in again.", { details: formatErrorDetails(error) }); } }); window.addEventListener("online", onOnline); return () => { window.removeEventListener("online", onOnline); }; }, [refresh]);
  useEffect(() => { if (riders.length === 1) setRiderId(riders[0].id); }, [riders]);

  const availableForItem = (itemId: string) => {
    const item = items.find((candidate) => candidate.id === itemId);
    const pendingDelta = movements.filter((movement) => movement.itemId === itemId && movement.syncStatus !== "synced")
      .reduce((sum, movement) => sum + (movement.type === "in" || movement.type === "return" ? movement.qty : movement.type === "out" ? -movement.qty : movement.qty), 0);
    return (item?.onHand ?? 0) + pendingDelta;
  };
  const balanceForLocal = (movement: LocalMovement) => movement.qty - movements
    .filter((ret) => (ret.type === "return" && ret.riderId === riderId && ret.sourceMovementId === movement.id) || (ret.type === "adjust" && ret.qty > 0 && (ret.correctsMovementId === movement.id || ret.note?.endsWith(`\n[correction:${movement.id}]`))))
    .reduce((sum, ret) => sum + ret.qty, 0) + movements
    .filter((correction) => correction.type === "adjust" && correction.qty < 0 && correction.correctsMovementId && movements.some((returned) => returned.id === correction.correctsMovementId && returned.type === "return" && returned.sourceMovementId === movement.id))
    .reduce((sum, correction) => sum + correction.qty, 0) - (movement.deliveredQty ?? 0);
  const balanceFor = (movement: LocalMovement) => movement.syncStatus === "synced" && balancesByMovement[movement.id] !== undefined
    ? balancesByMovement[movement.id]
    : movement.syncStatus === "synced" ? balanceForLocal(movement) : balanceForLocal(movement);
  const outstanding = movements.filter((m) => m.type === "out" && m.syncStatus === "synced" && m.riderId === riderId && balanceFor(m) > 0);
  const waitingOutSync = movements.some((m) => m.type === "out" && m.riderId === riderId && m.syncStatus !== "synced");
  const selectedOut = movements.find((m) => m.id === returnMovementId);
  const selectedOutItem = selectedOut && items.find((item) => item.id === selectedOut.itemId);
  const returnRemaining = selectedOut ? balanceFor(selectedOut) : 0;
  const hasUnconfirmedMovements = movements.some((movement) =>
    (movement.type === "out" || movement.type === "return") && movement.syncStatus !== "synced");
  const destinations = [...new Set(movements.map((m) => m.destination).filter((x): x is string => Boolean(x)))];
  const riderName = riders.find((rider) => rider.id === riderId)?.name ?? "This rider";
  const saveIssue = (() => {
    if (saving) return { message: "Saving…", fieldId: undefined };
    if (loading) return { message: "Loading Dispatch…", fieldId: undefined };
    if (!workspaceId) return { message: "Setting up your account…", fieldId: undefined };
    if (!riderId) return { message: "Choose a rider to continue.", fieldId: "dispatch-rider" };
    if (!date) return { message: "Choose a date to continue.", fieldId: "dispatch-date" };
    if (mode === "return") {
      if (!outstanding.length) return {
        message: waitingOutSync ? "Wait for this rider’s dispatch to upload." : `${riderName} has nothing out to return.`,
        fieldId: "outstanding-item",
      };
      if (!returnMovementId) return { message: "Choose the goods being returned.", fieldId: "outstanding-item" };
      if (movements.some((movement) => movement.type === "adjust" && movement.qty > 0 && (movement.correctsMovementId === returnMovementId || movement.note?.endsWith(`\n[correction:${returnMovementId}]`)) && movement.syncStatus !== "synced")) {
        return { message: "Wait for this Out correction to upload before recording a Return.", fieldId: "outstanding-item" };
      }
      const quantity = Number(returnQty);
      if (!Number.isInteger(quantity) || quantity <= 0 || quantity > returnRemaining) return {
        message: `Enter a whole quantity from 1 to ${returnRemaining} ${selectedOutItem?.unit ?? "units"}.`,
        fieldId: "return-qty",
      };
      return null;
    }
    for (const [index, line] of lines.entries()) {
      const prefix = `dispatch-line-${line.id}`;
      const productLabel = `Product ${index + 1}`;
      const item = items.find((candidate) => candidate.id === line.itemId);
      if (!line.clientId) return { message: `Choose a client for ${productLabel}.`, fieldId: `${prefix}-client` };
      if (!item) return { message: `Choose a product for ${productLabel}.`, fieldId: `${prefix}-item` };
      const queuedStock = movements.filter((movement) => movement.itemId === item.id && movement.syncStatus !== "synced")
        .reduce((sum, movement) => sum + (movement.type === "in" || movement.type === "return" ? movement.qty : movement.type === "out" ? -movement.qty : movement.qty), 0);
      const available = item.onHand + queuedStock;
      if (available <= 0) return { message: `${item.name} has 0 on hand. Receive goods first.`, fieldId: `${prefix}-item` };
      const quantity = Number(line.qty);
      if (!Number.isInteger(quantity) || quantity <= 0) return { message: `Enter a whole quantity greater than zero for ${productLabel}.`, fieldId: `${prefix}-qty` };
      const amount = parseAmount(line.amount);
      if (!line.amount.trim() || !Number.isFinite(amount) || amount < 0) return { message: `Enter the amount in naira for ${productLabel}.`, fieldId: `${prefix}-amount` };
      const formQuantity = lines.filter((other) => other.itemId === item.id).reduce((sum, other) => sum + (Number(other.qty) || 0), 0);
      if (formQuantity > available) return { message: `Only ${fmt(available)} ${item.unit} on hand for ${productLabel}. Reduce the quantity.`, fieldId: `${prefix}-qty` };
    }
    return null;
  })();
  const saveDisabledReason = saveIssue?.message ?? "";
  const saveDisabledFieldId = saveIssue?.fieldId;
  const fieldClass = (fieldId: string) => saveDisabledFieldId === fieldId || errorFieldId === fieldId
    ? errorFieldId === fieldId || (saveDisabledFieldId === fieldId && saveDisabledReason.startsWith("Only ")) ? "border-error ring-4 ring-red-100" : "border-primary ring-4 ring-blue-100"
    : "border-border";
  const fieldMessage = (fieldId: string) => errorFieldId === fieldId
    ? { text: error, error: true }
    : saveDisabledFieldId === fieldId ? { text: saveDisabledReason, error: saveDisabledReason.startsWith("Only ") } : null;

  function changeLine(id: string, field: keyof DispatchLine, value: string) { dismissError(); setStartAnotherAvailable(false); setLines((current) => current.map((line) => line.id === id ? { ...line, [field]: value, ...(field === "clientId" ? { itemId: "" } : {}) } : line)); }

  function startAnotherRider() {
    setLines([newLine()]); setReturnMovementId(""); setReturnQty("");
    setRiderId("");
    setStartAnotherAvailable(false); dismissMessage(); dismissError();
  }
  async function retrySync() {
    if (!navigator.onLine || !workspaceId || !userId) return;
    setSaving(true); dismissError(); dismissMessage();
    try {
      const result = await syncPendingMovements(supabase, { workspaceId, userId }, () => {});
      if (result.failed) {
        showError("Couldn't upload, tap to try again.", { details: result.errors[0] });
      } else {
        showSaved("Saved entries uploaded.");
        await refresh();
        window.dispatchEvent(new Event("sj-inventory-updated"));
      }
    } catch (syncError) {
      if (redirectToSignIn(syncError)) { setClients([]); setItems([]); setRiders([]); setMovements([]); setWorkspaceId(""); showError("Please sign in again.", { details: formatErrorDetails(syncError) }); }
      else showError("Couldn't upload, tap to try again.", { details: formatErrorDetails(syncError) });
    } finally { setSaving(false); }
  }
  function validateOut(): { message: string; fieldId: string } | null {
    if (!riderId) return { message: "Choose a rider to continue.", fieldId: "dispatch-rider" };
    if (!date) return { message: "Choose a dispatch date.", fieldId: "dispatch-date" };
    for (const [index, line] of lines.entries()) {
      const prefix = `dispatch-line-${line.id}`;
      const qty = Number(line.qty); const amount = parseAmount(line.amount); const item = items.find((i) => i.id === line.itemId);
      if (!line.clientId) return { message: `Choose a client for product ${index + 1}.`, fieldId: `${prefix}-client` };
      if (!item) return { message: `Choose the product for entry ${index + 1}.`, fieldId: `${prefix}-item` };
      if (!Number.isInteger(qty) || qty <= 0) return { message: `Enter a whole quantity greater than zero for ${item.name}.`, fieldId: `${prefix}-qty` };
      if (line.amount.trim() === "" || !Number.isFinite(amount) || amount < 0) return { message: `Enter the amount in naira for ${item.name}.`, fieldId: `${prefix}-amount` };
      const overlay = movements.filter((m) => m.itemId === item.id && m.syncStatus !== "synced").reduce((sum, m) => sum + (m.type === "in" || m.type === "return" ? m.qty : m.type === "out" ? -m.qty : m.qty), 0);
      const alreadyInForm = lines.filter((other) => other.itemId === item.id).reduce((sum, other) => sum + (Number(other.qty) || 0), 0);
      if (alreadyInForm > item.onHand + overlay) return { message: `Only ${fmt(item.onHand + overlay)} ${item.unit} on hand for ${item.name}. Reduce the quantity.`, fieldId: `${prefix}-qty` };
    }
    return null;
  }

  async function saveOut(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const issue = validateOut(); if (issue) { showError(issue.message, { fieldId: issue.fieldId }); return; }
    setSaving(true); dismissError(); dismissMessage();
    const runId = crypto.randomUUID(); const createdAt = new Date(`${date}T12:00:00`).toISOString(); const deviceTime = new Date().toISOString();
    const records: LocalMovement[] = lines.map((line) => ({ id: crypto.randomUUID(), workspaceId, itemId: line.itemId, userId, type: "out", qty: Number(line.qty), riderId, runId, runLineId: crypto.randomUUID(), amountNaira: parseAmount(line.amount), reference: line.reference.trim() || null, destination: line.destination.trim() || null, note: null, createdAt, deviceTime, syncStatus: "pending", includedInBase: false }));
    let savedLocally = false;
    try {
      await inventoryDb.transaction("rw", inventoryDb.movements, async () => {
        await inventoryDb.movements.bulkAdd(records);
      });
      savedLocally = true;
      setLines([newLine()]);
      setStartAnotherAvailable(true);
      if (!navigator.onLine) {
        setMovements((prev) => [...records, ...prev]);
        showSaved("Saved on this phone. It will upload when you're back online.", true);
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
        const detail = failedRecords.find((record) => record.syncError)?.syncError ?? result.errors[0] ?? "The save was not confirmed.";
        showError("Saved on this phone. Couldn't upload, tap to try again.", { details: detail });
      } else {
        const refreshedItems = await inventoryDb.items.where("workspaceId").equals(workspaceId).toArray();
        const summaries = records.map((record) => {
          const item = refreshedItems.find((candidate) => candidate.id === record.itemId) ?? items.find((candidate) => candidate.id === record.itemId);
          const before = items.find((candidate) => candidate.id === record.itemId)?.onHand ?? 0;
          const after = item?.onHand ?? Math.max(0, before - record.qty);
          return `${record.qty} ${record.qty === 1 ? item?.unit?.replace(/s$/, "") ?? "unit" : item?.unit ?? "units"} of ${item?.name ?? "product"} sent out; ${fmt(after)} ${item?.unit ?? "units"} on hand.`;
        });
        showSaved(`Out saved for ${riderName}. ${summaries.join(" ")}`);
      }
      window.dispatchEvent(new Event("sj-inventory-updated"));
    } catch (saveError) {
      const detail = formatErrorDetails(saveError);
      if (redirectToSignIn(saveError)) { setClients([]); setItems([]); setRiders([]); setMovements([]); setWorkspaceId(""); showError("Please sign in again.", { details: detail }); }
      else showError(savedLocally ? "Saved on this phone. Couldn't upload, tap to try again." : "Couldn't save this dispatch. Check the highlighted fields and try again.", { details: detail });
    }
    finally { setSaving(false); }
  }

  async function saveReturn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const qty = Number(returnQty);
    if (!riderId) { showError("Choose a rider to continue.", { fieldId: "dispatch-rider" }); return; }
    if (!selectedOut || !selectedOutItem) { showError("Choose the goods being returned.", { fieldId: "outstanding-item" }); return; }
    if (!returnMatchesSourceRider(selectedOut.riderId, riderId)) { showError("Choose an Out recorded for this rider.", { fieldId: "outstanding-item" }); return; }
    if (movements.some((movement) => movement.type === "adjust" && movement.qty > 0 && (movement.correctsMovementId === selectedOut.id || movement.note?.endsWith(`\n[correction:${selectedOut.id}]`)) && movement.syncStatus !== "synced")) { showError("Wait for this Out correction to upload before recording a Return.", { fieldId: "outstanding-item" }); return; }
    if (selectedOut.syncStatus !== "synced") { showError("Wait for this dispatch to upload before recording its return.", { fieldId: "outstanding-item" }); return; }
    if (!Number.isInteger(qty) || qty <= 0 || qty > returnRemaining) { showError(`Enter a whole quantity from 1 to ${returnRemaining} ${selectedOutItem.unit}.`, { fieldId: "return-qty" }); return; }
    setSaving(true); dismissError(); dismissMessage();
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
        if (!source || source.type !== "out" || source.item_id !== selectedOut.itemId || !returnMatchesSourceRider(source.rider_id, riderId)) {
          throw new Error("The selected dispatch could not be found for this rider and product.");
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
          const detail = savedRecord?.syncError ?? result.errors[0] ?? "The save was not confirmed.";
          showError("Saved on this phone. Couldn't upload, tap to try again.", { details: detail });
        } else {
          const updatedItem = await inventoryDb.items.get(selectedOutItem.id);
          const unit = qty === 1 ? selectedOutItem.unit.replace(/s$/, "") : selectedOutItem.unit;
          showSaved(`Return saved. ${qty} ${unit} of ${selectedOutItem.name} is back in stock. ${fmt(updatedItem?.onHand ?? selectedOutItem.onHand + qty)} ${selectedOutItem.unit} on hand.`);
        }
      } else {
        const unit = qty === 1 ? selectedOutItem.unit.replace(/s$/, "") : selectedOutItem.unit;
        showSaved(`Saved on this phone. It will upload when you're back online. ${qty} ${unit} of ${selectedOutItem.name} is recorded as a return.`, true);
      }
      setReturnQty(""); setReturnMovementId("");
      window.dispatchEvent(new Event("sj-inventory-updated"));
    } catch (saveError) {
      const detail = formatErrorDetails(saveError);
      if (redirectToSignIn(saveError)) { setClients([]); setItems([]); setRiders([]); setMovements([]); setWorkspaceId(""); showError("Please sign in again.", { details: detail }); }
      else showError(savedLocally ? "Saved on this phone. Couldn't upload, tap to try again." : "Couldn't save this return. Check the selected dispatch and try again.", { details: detail, fieldId: savedLocally ? undefined : "outstanding-item" });
    }
    finally { setSaving(false); }
  }

  function clearCurrentForm() {
    setStartAnotherAvailable(false);
    if (mode === "out") setLines([newLine()]);
    else { setReturnMovementId(""); setReturnQty(""); }
    dismissError(); dismissMessage();
  }

  return <div className="mx-auto max-w-5xl">
    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end"><div><p className="text-sm font-medium text-primary">Daily operations</p><h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-[30px]">Dispatch</h1><p className="mt-1.5 text-sm text-muted">Record goods taken by riders and what they bring back.</p></div></div>
    {error && !errorFieldId && <div className="mt-5"><ActionFeedback kind="error" message={error} details={errorDetail || undefined} onDismiss={dismissError} actionLabel={hasUnconfirmedMovements ? "Couldn't upload, tap to try again" : undefined} onAction={hasUnconfirmedMovements ? () => void retrySync() : undefined} /></div>}
    {loading ? <div role="status" aria-busy="true" className="mt-6 animate-pulse rounded-2xl border border-border bg-white p-8 text-sm text-muted">Loading Dispatch…</div> : <>
      <div className="mt-6 grid grid-cols-2 gap-2 sm:max-w-lg"><button type="button" aria-pressed={mode === "out"} onClick={() => { setMode("out"); setStartAnotherAvailable(false); dismissError(); dismissMessage(); }} className={`min-h-12 rounded-xl border px-4 text-sm font-semibold ${mode === "out" ? "border-slate-700 bg-slate-700 text-white" : "border-border bg-white text-slate-700"}`}>Out to rider</button><button type="button" aria-pressed={mode === "return"} onClick={() => { setMode("return"); setStartAnotherAvailable(false); dismissError(); dismissMessage(); }} className={`min-h-12 rounded-xl border px-4 text-sm font-semibold ${mode === "return" ? "border-primary-dark bg-white text-primary-dark ring-1 ring-primary-dark" : "border-border bg-white text-slate-700"}`}>Return</button></div>
      <form onSubmit={mode === "out" ? saveOut : saveReturn} className="mt-4 space-y-5 rounded-2xl border border-border bg-white p-4 shadow-[0_2px_12px_rgba(30,64,175,0.05)] sm:p-6">
        <div className="grid gap-4 sm:grid-cols-2"><div><label htmlFor="dispatch-rider" className="mb-2 block text-sm font-semibold">Rider <span className="text-error">*</span></label><select id="dispatch-rider" value={riderId} onChange={(e) => { dismissError(); setRiderId(e.target.value); setReturnMovementId(""); setStartAnotherAvailable(false); }} required aria-invalid={Boolean(saveDisabledFieldId === "dispatch-rider" || errorFieldId === "dispatch-rider")} className={`h-12 w-full rounded-xl border bg-white px-3 ${fieldClass("dispatch-rider")}`}><option value="" disabled>Choose rider</option>{riders.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>{fieldMessage("dispatch-rider") && <p className={`mt-1.5 text-sm ${fieldMessage("dispatch-rider")!.error ? "text-error" : "text-primary"}`} role={fieldMessage("dispatch-rider")!.error ? "alert" : "status"}>{fieldMessage("dispatch-rider")!.text}</p>}{riders.length === 0 && <p className="mt-2 text-sm text-muted">No riders yet. <Link href="/settings" className="font-semibold text-primary underline">Add riders in Settings</Link></p>}</div><div><label htmlFor="dispatch-date" className="mb-2 block text-sm font-semibold">Date</label><input id="dispatch-date" type="date" value={date} onChange={(e) => { dismissError(); setDate(e.target.value); setStartAnotherAvailable(false); }} required aria-invalid={Boolean(saveDisabledFieldId === "dispatch-date" || errorFieldId === "dispatch-date")} className={`h-12 w-full rounded-xl border px-3 ${fieldClass("dispatch-date")}`} />{fieldMessage("dispatch-date") && <p className={`mt-1.5 text-sm ${fieldMessage("dispatch-date")!.error ? "text-error" : "text-primary"}`}>{fieldMessage("dispatch-date")!.text}</p>}</div></div>
        {mode === "out" ? <>
          <div className="space-y-4">{lines.map((line, index) => { const clientItems = items.filter((item) => item.clientId === line.clientId); const item = items.find((x) => x.id === line.itemId); return <section key={line.id} className="rounded-xl border border-border bg-slate-50 p-4"><div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold text-foreground">Product {index + 1}</h2>{lines.length > 1 && <button type="button" aria-label={`Remove line ${index + 1}`} onClick={() => setLines((prev) => prev.filter((x) => x.id !== line.id))} className="flex size-11 items-center justify-center rounded-lg text-muted hover:bg-white hover:text-error"><Trash2 size={17} /></button>}</div><div className="grid gap-3 sm:grid-cols-2"><div><label htmlFor={`dispatch-line-${line.id}-client`} className="mb-1.5 block text-xs font-semibold">Client</label><select id={`dispatch-line-${line.id}-client`} aria-invalid={Boolean(saveDisabledFieldId === `dispatch-line-${line.id}-client` || errorFieldId === `dispatch-line-${line.id}-client`)} value={line.clientId} onChange={(e) => changeLine(line.id, "clientId", e.target.value)} required className={`h-12 w-full rounded-xl border bg-white px-3 ${fieldClass(`dispatch-line-${line.id}-client`)}`}><option value="" disabled>Choose client</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>{fieldMessage(`dispatch-line-${line.id}-client`) && <p className={`mt-1.5 text-sm ${fieldMessage(`dispatch-line-${line.id}-client`)!.error ? "text-error" : "text-primary"}`}>{fieldMessage(`dispatch-line-${line.id}-client`)!.text}</p>}</div><div><label htmlFor={`dispatch-line-${line.id}-item`} className="mb-1.5 block text-xs font-semibold">Product</label><select id={`dispatch-line-${line.id}-item`} aria-invalid={Boolean(saveDisabledFieldId === `dispatch-line-${line.id}-item` || errorFieldId === `dispatch-line-${line.id}-item`)} value={line.itemId} onChange={(e) => changeLine(line.id, "itemId", e.target.value)} required disabled={!line.clientId} className={`h-12 w-full rounded-xl border bg-white px-3 ${fieldClass(`dispatch-line-${line.id}-item`)}`}><option value="" disabled>Choose product</option>{clientItems.map((i) => { const available = availableForItem(i.id); return <option key={i.id} value={i.id} disabled={available <= 0}>{i.name} · {fmt(available)} {i.unit}{available <= 0 ? " · receive goods first" : ""}</option>; })}</select><p className="mt-1 text-sm text-muted">{clientItems.every((candidate) => availableForItem(candidate.id) <= 0) ? "No stock available for this client. " : ""}Not listed? <Link href={`/receive?clientId=${encodeURIComponent(line.clientId)}`} className="font-semibold text-primary underline">Receive goods first</Link></p>{fieldMessage(`dispatch-line-${line.id}-item`) && <p className={`mt-1.5 text-sm ${fieldMessage(`dispatch-line-${line.id}-item`)!.error ? "text-error" : "text-primary"}`}>{fieldMessage(`dispatch-line-${line.id}-item`)!.text}</p>}{item && <p className="mt-1 text-xs text-muted">{fmt(availableForItem(item.id))} {item.unit} on hand</p>}</div><div><label htmlFor={`dispatch-line-${line.id}-qty`} className="mb-1.5 block text-xs font-semibold">Quantity going out</label><input id={`dispatch-line-${line.id}-qty`} aria-invalid={Boolean(saveDisabledFieldId === `dispatch-line-${line.id}-qty` || errorFieldId === `dispatch-line-${line.id}-qty`)} type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" value={line.qty} onChange={(e) => changeLine(line.id, "qty", e.target.value.replace(/\D/g, ""))} required className={`h-12 w-full rounded-xl border bg-white px-3 ${fieldClass(`dispatch-line-${line.id}-qty`)}`} />{fieldMessage(`dispatch-line-${line.id}-qty`) && <p className={`mt-1.5 text-sm ${fieldMessage(`dispatch-line-${line.id}-qty`)!.error ? "text-error" : "text-primary"}`}>{fieldMessage(`dispatch-line-${line.id}-qty`)!.text}</p>}</div><div><label htmlFor={`dispatch-line-${line.id}-amount`} className="mb-1.5 block text-xs font-semibold">Amount (₦) · enter manually</label><input id={`dispatch-line-${line.id}-amount`} aria-invalid={Boolean(saveDisabledFieldId === `dispatch-line-${line.id}-amount` || errorFieldId === `dispatch-line-${line.id}-amount`)} type="text" inputMode="decimal" autoComplete="off" value={line.amount} onChange={(e) => changeLine(line.id, "amount", formatAmount(e.target.value))} required className={`h-12 w-full rounded-xl border bg-white px-3 ${fieldClass(`dispatch-line-${line.id}-amount`)}`} />{fieldMessage(`dispatch-line-${line.id}-amount`) && <p className={`mt-1.5 text-sm ${fieldMessage(`dispatch-line-${line.id}-amount`)!.error ? "text-error" : "text-primary"}`}>{fieldMessage(`dispatch-line-${line.id}-amount`)!.text}</p>}</div><div><label htmlFor={`dispatch-line-${line.id}-destination`} className="mb-1.5 block text-xs font-semibold">Where it is going</label><input id={`dispatch-line-${line.id}-destination`} aria-label={`Destination for line ${index+1}`} autoComplete="off" list={`dest-${line.id}`} value={line.destination} onChange={(e) => changeLine(line.id, "destination", e.target.value)} placeholder="Destination or recipient" className="h-12 w-full rounded-xl border border-border bg-white px-3" /><datalist id={`dest-${line.id}`}>{destinations.map((d) => <option key={d} value={d} />)}</datalist></div><div><label htmlFor={`dispatch-line-${line.id}-reference`} className="mb-1.5 block text-xs font-semibold">Waybill / reference · optional</label><input id={`dispatch-line-${line.id}-reference`} aria-label={`Waybill or reference for line ${index+1}`} autoComplete="off" value={line.reference} onChange={(e) => changeLine(line.id, "reference", e.target.value)} className="h-12 w-full rounded-xl border border-border bg-white px-3" /></div></div></section>; })}</div>
          <button type="button" onClick={() => { setStartAnotherAvailable(false); setLines((prev) => [...prev, newLine()]); }} className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-border px-4 text-sm font-semibold text-primary hover:bg-surface"><Plus size={17} /> Add another product</button>
          <div className="rounded-xl bg-surface px-4 py-3 text-sm"><p className="font-semibold text-primary-dark">Run totals</p><p className="mt-1 text-muted">{riderName} · {new Date(`${date}T12:00:00`).toLocaleDateString()}</p>{lines.map((l) => { const item = items.find((i) => i.id === l.itemId); return item ? <p key={l.id} className="mt-1 text-muted">{item.name}: {l.qty || 0} {item.unit} · ₦{parseAmount(l.amount || "0").toLocaleString()}</p> : null; })}<p className="mt-2 font-semibold text-foreground">Total: ₦{lines.reduce((sum, l) => sum + (parseAmount(l.amount) || 0), 0).toLocaleString()}</p></div>
        </> : <><div><label htmlFor="outstanding-item" className="mb-2 block text-sm font-semibold">Outstanding item from this rider</label><select id="outstanding-item" value={returnMovementId} onChange={(e) => { dismissError(); setReturnMovementId(e.target.value); }} required aria-invalid={Boolean(saveDisabledFieldId === "outstanding-item" || errorFieldId === "outstanding-item")} className={`h-12 w-full rounded-xl border bg-white px-3 ${fieldClass("outstanding-item")}`}><option value="" disabled>Choose what the rider is returning</option>{outstanding.map((m) => { const item = items.find((i) => i.id === m.itemId); return <option key={m.id} value={m.id}>{item?.name ?? "Item"} · {balanceFor(m)} {item?.unit ?? "units"} still out · {m.destination ?? "No destination"} · {movementTime(m)}</option>; })}</select>{fieldMessage("outstanding-item") && <p className={`mt-1.5 text-sm ${fieldMessage("outstanding-item")!.error ? "text-error" : "text-primary"}`}>{fieldMessage("outstanding-item")!.text}</p>}{outstanding.length === 0 && riderId && <p className="mt-2 text-sm text-muted">{waitingOutSync ? "This rider’s dispatch is waiting to upload. Try again after it uploads." : "This rider has nothing out right now. Returns can only be recorded for goods that went out."}</p>}</div>{selectedOut && selectedOutItem && <div className="rounded-xl border border-border bg-surface p-4"><p className="text-sm font-semibold">{selectedOutItem.name} · {returnRemaining} {selectedOutItem.unit} still with rider</p><label htmlFor="return-qty" className="mb-2 mt-3 block text-sm font-semibold">Quantity returned</label><input id="return-qty" type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" value={returnQty} onChange={(e) => { dismissError(); setReturnQty(e.target.value.replace(/\D/g, "")); }} required aria-invalid={Boolean(saveDisabledFieldId === "return-qty" || errorFieldId === "return-qty")} className={`h-12 w-full rounded-xl border bg-white px-3 ${fieldClass("return-qty")}`} />{fieldMessage("return-qty") && <p className={`mt-1.5 text-sm ${fieldMessage("return-qty")!.error ? "text-error" : "text-primary"}`}>{fieldMessage("return-qty")!.text}</p>}</div>}</>}
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">{saveDisabledReason && !saveDisabledFieldId && !errorFieldId && <p className="text-sm font-medium text-primary sm:basis-full" role="status">{saveDisabledReason}</p>}<button type="submit" disabled={saving || Boolean(saveDisabledReason)} title={saveDisabledReason || undefined} className={`flex min-h-[54px] w-full items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-300 sm:w-auto sm:min-w-64 ${mode === "out" ? "bg-slate-700 hover:bg-slate-800" : "bg-primary-dark hover:bg-primary"}`}>{saving ? <LoaderCircle size={18} className="animate-spin" /> : <Check size={18} />}{saving ? "Saving…" : mode === "out" ? "Save dispatch" : "Save return"}</button>{mode === "out" && startAnotherAvailable && <button type="button" onClick={startAnotherRider} className="min-h-11 rounded-xl border border-primary px-4 text-sm font-semibold text-primary hover:bg-blue-50">Save and start another rider</button>}<button type="button" onClick={clearCurrentForm} disabled={saving} className="min-h-11 rounded-xl border border-border px-4 text-sm font-semibold text-muted hover:bg-surface disabled:opacity-50">Clear form</button>{message && <ActionFeedback kind={messageKind} message={message} onDismiss={dismissMessage} />}</div>
      </form>

    </>}
  </div>;
}
