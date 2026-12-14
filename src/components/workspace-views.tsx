"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Boxes,
  CalendarDays,
  Check,
  ChevronDown,
  LoaderCircle,
  Plus,
  Search,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { inventoryDb, type CachedClient, type CachedItem, type CachedRider, type LocalMovement } from "@/lib/inventory-db";
import { syncPendingMovements } from "@/lib/movement-sync";
import { ActionFeedback } from "@/components/action-feedback";
import { StaleDataNotice } from "@/components/stale-data-notice";
import { playActionFeedback } from "@/lib/action-feedback";
import { UNIT_LABEL_MAX_LENGTH, validateUnitLabel } from "@/lib/unit-validation";
import { correctionMatchesSource } from "@/lib/rider-balance";
import { formatErrorDetails } from "@/lib/error-details";
import { ExportButtons } from "@/components/export-buttons";
import type { ExportColumn, ExportGroup, ExportRow } from "@/lib/export-types";
import { buildDailyReportRows, type DailyDelivery, type DailyMovement, type DailyReportProduct } from "@/lib/daily-report";
import { isAuthenticationError, redirectToSignIn, requireActiveSession } from "@/lib/auth-session";
import { fetchAllPages } from "@/lib/supabase-pagination";
import { displayNameFromMetadata, shouldNudgePassword } from "@/lib/account-profile";

type MovementType = "in" | "out" | "return" | "adjust";
type Section = "Home" | "Stock" | "History" | "Reports";

interface MovementRow {
  id: string;
  workspaceId: string;
  itemId: string;
  userId: string;
  type: MovementType;
  qty: number;
  riderId?: string | null;
  runId?: string | null;
  sourceMovementId?: string | null;
  amountNaira?: number | null;
  reference: string | null;
  destination: string | null;
  note: string | null;
  correctsMovementId?: string | null;
  cancelsDispatch?: boolean;
  createdAt: string;
  deviceTime: string | null;
  syncStatus?: LocalMovement["syncStatus"];
  syncError?: string;
  includedInBase?: boolean;
}

function localDateInput(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

function dateStart(value: string) {
  return new Date(`${value}T00:00:00`).toISOString();
}

function dateAfterEnd(value: string) {
  const end = new Date(`${value}T00:00:00`);
  end.setDate(end.getDate() + 1);
  return end.toISOString();
}

function signedQty(movement: Pick<MovementRow, "type" | "qty">) {
  if (movement.type === "out") return -movement.qty;
  return movement.qty;
}

function movementLabel(type: MovementType) {
  if (type === "in") return "Received";
  if (type === "out") return "Out";
  if (type === "return") return "Returned";
  return "Adjustment";
}

function formatQuantity(quantity: number) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: Number.isInteger(quantity) ? 0 : 3 }).format(quantity);
}

function movementEntryTime(movement: Pick<MovementRow, "deviceTime" | "createdAt">) {
  return movement.deviceTime || movement.createdAt;
}

function correctionTargetId(note: string | null) {
  return note?.match(/\n\[correction:([^\]]+)\]$/)?.[1]
    ?? note?.match(/^Correction for ([^:]+):/)?.[1]
    ?? null;
}

function visibleMovementNote(note: string | null) {
  return note?.replace(/\n\[correction:[^\]]+\]$/, "") ?? "";
}

function compareMovementEntryTime(a: MovementRow, b: MovementRow) {
  return Date.parse(movementEntryTime(b)) - Date.parse(movementEntryTime(a)) || Date.parse(b.createdAt) - Date.parse(a.createdAt);
}

function useInventorySnapshot() {
  const supabase = useMemo(() => createClient(), []);
  const [clients, setClients] = useState<CachedClient[]>([]);
  const [items, setItems] = useState<CachedItem[]>([]);
  const [riders, setRiders] = useState<CachedRider[]>([]);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [workspaceId, setWorkspaceId] = useState("");
  const [userId, setUserId] = useState("");
  const [online, setOnline] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [errorDetail, setErrorDetail] = useState("");
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [sessionInvalid, setSessionInvalid] = useState(false);
  const dismissError = useCallback(() => { setError(""); setErrorDetail(""); }, []);
  const invalidateSession = useCallback((cause: unknown) => {
    if (!isAuthenticationError(cause)) return false;
    setSessionInvalid(true);
    setClients([]); setItems([]); setRiders([]); setMovements([]);
    setError("Please sign in again."); setErrorDetail(formatErrorDetails(cause));
    redirectToSignIn(cause);
    return true;
  }, []);

  const refreshLocal = useCallback(async (workspaceOverride?: string) => {
    const [storedWorkspace, storedUser] = await Promise.all([
      inventoryDb.settings.get("workspaceId"),
      inventoryDb.settings.get("userId"),
    ]);
    const targetWorkspace = workspaceOverride || storedWorkspace?.value || "";
    if (!targetWorkspace) return;
    const [cachedClients, cachedItems, cachedRiders, cachedMovements] = await Promise.all([
      inventoryDb.clients.where("workspaceId").equals(targetWorkspace).toArray(),
      inventoryDb.items.where("workspaceId").equals(targetWorkspace).toArray(),
      inventoryDb.riders.where("workspaceId").equals(targetWorkspace).toArray(),
      inventoryDb.movements.where("workspaceId").equals(targetWorkspace).toArray(),
    ]);
    setWorkspaceId(targetWorkspace);
    if (storedUser?.value) setUserId(storedUser.value);
    setClients(cachedClients.sort((a, b) => a.name.localeCompare(b.name)));
    setItems(cachedItems.sort((a, b) => a.name.localeCompare(b.name)));
    setRiders(cachedRiders);
    setMovements(cachedMovements);
  }, []);

  const refreshOnline = useCallback(async () => {
    if (!navigator.onLine) return;
    const session = await requireActiveSession(supabase);
    const { data: member, error: memberError } = await supabase.from("members")
      .select("workspace_id").eq("user_id", session.user.id).limit(1).maybeSingle();
    if (memberError) throw memberError;
    if (!member) throw new Error("Your account isn't linked to a business yet. Ask the owner to add you.");
    const currentWorkspace = member.workspace_id as string;

    const interrupted = await inventoryDb.movements.where("workspaceId").equals(currentWorkspace)
      .filter((movement) => movement.syncStatus === "syncing").toArray();
    for (const movement of interrupted) {
      await inventoryDb.movements.update(movement.id, { syncStatus: "pending" });
    }
    const queueSyncResult = await syncPendingMovements(supabase, { workspaceId: currentWorkspace, userId: session.user.id }, () => {});
    setErrorDetail(queueSyncResult.errors[0] ?? "");

    const queuedLocal = await inventoryDb.movements.where("workspaceId").equals(currentWorkspace)
      .filter((movement) => movement.syncStatus !== "synced").toArray();
    let confirmedIds: string[] = [];
    if (queuedLocal.length) {
      const batches = await Promise.all(Array.from({ length: Math.ceil(queuedLocal.length / 1000) }, (_, index) =>
        fetchAllPages(supabase.from("movements").select("id").eq("workspace_id", currentWorkspace)
          .in("id", queuedLocal.slice(index * 1000, (index + 1) * 1000).map((movement) => movement.id)).order("id"))));
      confirmedIds = batches.flat().map((row) => row.id as string);
    }

    const [clientRows, itemRows, levelRows, riderRows] = await Promise.all([
      fetchAllPages(supabase.from("clients").select("id,workspace_id,name").eq("workspace_id", currentWorkspace).order("name").order("id")),
      fetchAllPages(supabase.from("items").select("id,workspace_id,client_id,name,sku,unit,reorder_level").eq("workspace_id", currentWorkspace).order("name").order("id")),
      fetchAllPages(supabase.from("stock_levels").select("item_id,on_hand").eq("workspace_id", currentWorkspace).order("item_id")),
      fetchAllPages(supabase.from("riders").select("id,workspace_id,name,active").eq("workspace_id", currentWorkspace).order("id")),
    ]);
    const levels = new Map(levelRows.map((row) => [row.item_id, Number(row.on_hand)]));
    const nextClients: CachedClient[] = clientRows.map((row) => ({ id: row.id, workspaceId: row.workspace_id, name: row.name }));
    const nextItems: CachedItem[] = itemRows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      clientId: row.client_id,
      name: row.name,
      sku: row.sku,
      unit: row.unit,
      reorderLevel: Number(row.reorder_level),
      onHand: levels.get(row.id) ?? 0,
    }));
    const nextRiders: CachedRider[] = riderRows.map((row) => ({ id: row.id, workspaceId: row.workspace_id, name: row.name, active: row.active }));

    await inventoryDb.transaction("rw", inventoryDb.clients, inventoryDb.items, inventoryDb.riders, inventoryDb.movements, inventoryDb.settings, async () => {
      await inventoryDb.clients.where("workspaceId").equals(currentWorkspace).delete();
      await inventoryDb.items.where("workspaceId").equals(currentWorkspace).delete();
      await inventoryDb.riders.where("workspaceId").equals(currentWorkspace).delete();
      await inventoryDb.clients.bulkPut(nextClients);
      await inventoryDb.items.bulkPut(nextItems);
      await inventoryDb.riders.bulkPut(nextRiders);
      await inventoryDb.settings.bulkPut([
        { key: "workspaceId", value: currentWorkspace },
        { key: "userId", value: session.user.id },
      ]);
      const synced = await inventoryDb.movements.where("workspaceId").equals(currentWorkspace)
        .filter((movement) => movement.syncStatus === "synced").toArray();
      for (const movement of synced) await inventoryDb.movements.update(movement.id, { includedInBase: true });
      for (const movementId of confirmedIds) {
        await inventoryDb.movements.update(movementId, { syncStatus: "synced", syncError: undefined, includedInBase: true });
      }
    });

    await refreshLocal(currentWorkspace);
    setRiders(nextRiders);
    setUserId(session.user.id);
    setSessionInvalid(false);
    setRefreshFailed(false);
    setOnline(true);
    setError(queueSyncResult.failed ? "Couldn't upload, tap to try again." : "");
    if (!queueSyncResult.failed) setErrorDetail("");
  }, [refreshLocal, supabase]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        setOnline(navigator.onLine);
        if (navigator.onLine) {
          try {
            await refreshOnline();
          } catch (error) {
            if (alive && invalidateSession(error)) return;
            await refreshLocal();
            if (alive) { setRefreshFailed(true); setError("Couldn't load the latest data. Showing saved data from this phone."); setErrorDetail(formatErrorDetails(error)); }
          }
        } else {
          const cachedWorkspace = await inventoryDb.settings.get("workspaceId");
          await refreshLocal();
          if (!cachedWorkspace) setError("Connect once to load your saved inventory for offline use.");
        }
      } catch (error) {
        if (alive && !invalidateSession(error)) { setRefreshFailed(true); setError(navigator.onLine ? "Couldn't load the latest data. Try again." : "Showing saved data from this phone."); setErrorDetail(formatErrorDetails(error)); }
      } finally {
        if (alive) setLoading(false);
      }
    };
    const handleOnline = () => {
      if (!navigator.onLine) {
        setOnline(false);
        return;
      }
      setOnline(true);
      void refreshOnline().catch((error) => { if (!invalidateSession(error)) { setRefreshFailed(true); setError("Couldn't load the latest data. Showing saved data from this phone."); setErrorDetail(formatErrorDetails(error)); } });
    };
    const handleOffline = () => setOnline(false);
    const handleLocalUpdate = () => {
      if (navigator.onLine) void refreshOnline().catch(async (error) => {
        if (!invalidateSession(error)) {
          await refreshLocal();
          setRefreshFailed(true);
          setError("Couldn't load the latest data. Try again."); setErrorDetail(formatErrorDetails(error));
        }
      });
      else void refreshLocal();
    };
    void load();
    window.addEventListener("online", handleOnline);
    window.addEventListener("focus", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("sj-inventory-updated", handleLocalUpdate);
    return () => {
      alive = false;
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("focus", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("sj-inventory-updated", handleLocalUpdate);
    };
  }, [invalidateSession, refreshLocal, refreshOnline]);

  const hasPendingMovements = movements.some((movement) => movement.syncStatus !== "synced");
  useEffect(() => {
    if (!online || !hasPendingMovements) return;
    const retryTimer = window.setInterval(() => {
      void refreshOnline().catch((error) => { if (!invalidateSession(error)) { setRefreshFailed(true); setError("Couldn't upload, tap to try again."); setErrorDetail(formatErrorDetails(error)); } });
    }, 30_000);
    return () => window.clearInterval(retryTimer);
  }, [hasPendingMovements, invalidateSession, online, refreshOnline]);

  const visibleItems = useMemo(() => {
    const localDelta = new Map<string, number>();
    for (const movement of movements) {
      if (movement.includedInBase) continue;
      localDelta.set(movement.itemId, (localDelta.get(movement.itemId) ?? 0) + signedQty(movement));
    }
    return items.map((item) => ({ ...item, onHand: item.onHand + (localDelta.get(item.id) ?? 0) }));
  }, [items, movements]);

  return { supabase, clients, items: visibleItems, riders, movements, workspaceId, userId, online, loading, error, errorDetail, refreshFailed, dismissError, refreshLocal, refreshOnline, sessionInvalid, invalidateSession };
}

export function WorkspaceViews({ section }: { section: Section }) {
  const data = useInventorySnapshot();
  if (data.sessionInvalid) return <main className="mx-auto min-h-screen w-full max-w-3xl px-4 py-12"><p role="alert" className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm font-medium text-blue-900">Please sign in again.</p><Link href="/login?reason=session" className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-primary px-4 text-sm font-semibold text-white">Sign in</Link></main>;
  if (data.loading && !data.workspaceId) return <div role="status" aria-label="Setting up your account" aria-busy="true" className="min-h-[50vh] animate-pulse space-y-6">
    <span className="sr-only">Setting up your account…</span>
    <div><div className="h-3 w-28 rounded bg-slate-200" /><div className="mt-3 h-8 w-56 rounded bg-slate-200" /><div className="mt-2 h-4 w-72 max-w-full rounded bg-slate-100" /></div>
    <div className="grid gap-4 sm:grid-cols-3">{[0, 1, 2].map((item) => <div key={item} className="h-32 rounded-2xl border border-border bg-white p-5"><div className="h-3 w-24 rounded bg-slate-100" /><div className="mt-5 h-7 w-16 rounded bg-slate-200" /><div className="mt-3 h-3 w-32 rounded bg-slate-100" /></div>)}</div>
    <div className="grid gap-5 xl:grid-cols-2">{[0, 1].map((item) => <div key={item} className="h-64 rounded-2xl border border-border bg-white p-5"><div className="h-4 w-28 rounded bg-slate-200" /><div className="mt-2 h-3 w-40 rounded bg-slate-100" /><div className="mt-7 space-y-4">{[0, 1, 2].map((row) => <div key={row} className="h-10 rounded-lg bg-slate-100" />)}</div></div>)}</div>
  </div>;
  if (section === "Home") return <HomeDashboard data={data} />;
  if (section === "Stock") return <StockBrowser data={data} />;
  if (section === "History") return <MovementHistory data={data} />;
  return <DailyReports data={data} />;
}

type InventoryData = ReturnType<typeof useInventorySnapshot>;

function HomeDashboard({ data }: { data: InventoryData }) {
  const { supabase, workspaceId, online, movements, invalidateSession, sessionInvalid } = data;
  const [todayRows, setTodayRows] = useState<MovementRow[]>([]);
  const [recentRows, setRecentRows] = useState<MovementRow[]>([]);
  const [riderRows, setRiderRows] = useState<MovementRow[]>([]);
  const [lineBalances, setLineBalances] = useState<Array<{ riderId: string; remaining: number }>>([]);
  const [deliveredToday, setDeliveredToday] = useState(0);
  const [riderBalanceConfirmed, setRiderBalanceConfirmed] = useState(false);
  const [metricError, setMetricError] = useState("");
  const [metricErrorDetail, setMetricErrorDetail] = useState("");
  const [metricRefreshKey, setMetricRefreshKey] = useState(0);
  const [accountName, setAccountName] = useState("");
  const [showPasswordNudge, setShowPasswordNudge] = useState(false);
  const today = new Date();
  const todayLabel = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(today);
  const byItem = new Map(data.items.map((item) => [item.id, item]));
  const byClient = new Map(data.clients.map((client) => [client.id, client]));
  const homeClientCount = new Set(data.clients.map((client) => client.id)).size;
  const byRider = new Map(data.riders.map((rider) => [rider.id, rider]));
  const localToday = movements.filter((row) => (!online || !row.includedInBase) && new Date(movementEntryTime(row)).toDateString() === today.toDateString());
  const combinedToday = [...todayRows, ...localToday.filter((row) => !todayRows.some((serverRow) => serverRow.id === row.id))];
  const received = combinedToday.filter((row) => row.type === "in").reduce((sum, row) => sum + row.qty, 0);
  const dispatched = combinedToday.filter((row) => row.type === "out").reduce((sum, row) => sum + row.qty, 0);
  const returnedToday = combinedToday.filter((row) => row.type === "return").reduce((sum, row) => sum + row.qty, 0);
  const totalsByUnit = [...data.items.reduce((totals, item) => totals.set(item.unit, (totals.get(item.unit) ?? 0) + item.onHand), new Map<string, number>())];
  const stillWithRiders = lineBalances.reduce((sum, line) => sum + line.remaining, 0);
  const ridersOutside = new Set(lineBalances.filter((line) => line.remaining > 0).map((line) => line.riderId)).size;
  const lowStock = data.items.filter((item) => item.onHand <= item.reorderLevel).sort((a, b) => a.onHand - b.onHand);
  const shownRecent = [...recentRows, ...movements.filter((row) => !online || row.syncStatus !== "synced")]
    .filter((row, index, rows) => rows.findIndex((other) => other.id === row.id) === index)
    .sort(compareMovementEntryTime).slice(0, 5);

  useEffect(() => {
    let alive = true;
    void supabase.auth.getUser().then(({ data: { user } }) => {
      if (!alive || !user) return;
      setAccountName(displayNameFromMetadata(user.user_metadata, user.email));
      setShowPasswordNudge(shouldNudgePassword(user.user_metadata));
    });
    return () => { alive = false; };
  }, [supabase]);

  useEffect(() => {
    if (!workspaceId) { setRiderBalanceConfirmed(false); return; }
    if (!online) return;
    let alive = true;
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const tomorrow = new Date(todayStart);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const load = async () => {
      try {
        await requireActiveSession(supabase);
        const loadToday = async () => fetchAllPages(supabase.from("movement_entry_times")
              .select("id,workspace_id,item_id,user_id,type,qty,reference,destination,note,created_at,device_time,rider_id,entry_time")
              .eq("workspace_id", workspaceId).gte("entry_time", todayStart.toISOString()).lt("entry_time", tomorrow.toISOString())
              .order("entry_time", { ascending: false }));
        const loadRiderRows = async () => fetchAllPages(supabase.from("movement_entry_times")
              .select("id,workspace_id,item_id,user_id,type,qty,reference,destination,note,created_at,device_time,rider_id,source_movement_id,corrects_movement_id,cancels_dispatch")
              .eq("workspace_id", workspaceId).in("type", ["out", "return", "adjust"])
              .order("id"));
        const [dayRows, recentResult, riderRowsResult] = await Promise.all([
          loadToday(),
          supabase.from("movement_entry_times").select("id,workspace_id,item_id,user_id,type,qty,reference,destination,note,created_at,device_time,rider_id,entry_time")
            .eq("workspace_id", workspaceId).order("entry_time", { ascending: false }).limit(5),
          loadRiderRows(),
        ]);
        if (recentResult.error) throw recentResult.error;
        const [deliveryRows, balances] = await Promise.all([
          fetchAllPages(supabase.from("dispatch_delivery_entry_times").select("dispatch_line_id,qty_delta,entry_time").eq("workspace_id", workspaceId).order("id")),
          fetchAllPages(supabase.from("dispatch_line_balances").select("dispatch_line_id,rider_id,remaining").eq("workspace_id", workspaceId).order("dispatch_line_id")),
        ]);
        const dailyDelivered = deliveryRows.filter((row) => {
          const time = Date.parse(row.entry_time); return time >= todayStart.getTime() && time < tomorrow.getTime();
        }).reduce((sum, row) => sum + Number(row.qty_delta), 0);
        const toRow = (row: Record<string, unknown>): MovementRow => ({
          id: String(row.id), workspaceId: String(row.workspace_id), itemId: String(row.item_id), userId: String(row.user_id),
          type: row.type as MovementType, qty: Number(row.qty), reference: row.reference as string | null,
          destination: row.destination as string | null, note: row.note as string | null, createdAt: String(row.created_at),
          riderId: row.rider_id as string | null,
          sourceMovementId: row.source_movement_id as string | null,
          correctsMovementId: row.corrects_movement_id as string | null,
          cancelsDispatch: row.cancels_dispatch as boolean | undefined,
          deviceTime: (row.entry_time ?? row.device_time) as string | null, syncStatus: "synced", includedInBase: true,
        });
        if (alive) {
          setTodayRows(dayRows.map((row) => toRow(row)));
          setRecentRows(recentResult.data.map((row) => toRow(row)));
          setRiderRows(riderRowsResult.map((row) => toRow(row)));
          setLineBalances(balances.filter((row) => Number(row.remaining) > 0).map((row) => ({ riderId: row.rider_id, remaining: Number(row.remaining) })));
          setDeliveredToday(dailyDelivered);
          setRiderBalanceConfirmed(true);
          setMetricError("");
          setMetricErrorDetail("");
        }
      } catch (error) {
        if (alive && (invalidateSession(error) || sessionInvalid)) {
          setRiderBalanceConfirmed(false); setTodayRows([]); setRecentRows([]); setRiderRows([]);
          setMetricError("Please sign in again."); setMetricErrorDetail(formatErrorDetails(error));
        } else if (alive) {
          setMetricError("Couldn’t load today’s movements. Showing saved entries from this phone."); setMetricErrorDetail(formatErrorDetails(error));
        }
      }
    };
    void load();
    return () => { alive = false; };
  }, [invalidateSession, metricRefreshKey, online, sessionInvalid, supabase, workspaceId]);

  const hasHomeData = Boolean(data.items.length || data.movements.length || todayRows.length || recentRows.length || riderRows.length);
  const showingStaleData = hasHomeData && (data.refreshFailed || Boolean(metricError && !sessionInvalid));
  const retryHome = () => {
    if (data.refreshFailed) void data.refreshOnline().catch(() => {});
    if (metricError) setMetricRefreshKey((key) => key + 1);
  };

  return <>
    <div><p className="text-sm font-medium text-primary">{todayLabel}</p><h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-[30px]">{accountName ? `Hello, ${accountName}` : "Inventory today"}</h1><p className="mt-1.5 text-sm text-muted">A clear view of what came in, went out, and what remains.</p></div>
    {showPasswordNudge && <div role="status" className="mt-5 flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><p>Please set your own password. Go to <Link className="font-semibold underline" href="/settings#change-password">Settings &gt; Change password</Link>.</p><button type="button" aria-label="Dismiss password reminder" onClick={() => setShowPasswordNudge(false)} className="rounded px-2 font-semibold">Dismiss</button></div>}
    <section className="mt-5 flex flex-wrap gap-3"><Link href="/record" className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark sm:px-8"><ArrowUpFromLine size={18} />Dispatch goods</Link><Link href="/settlements" className="flex min-h-14 items-center justify-center gap-2 rounded-xl border border-primary bg-white px-4 text-sm font-semibold text-primary hover:bg-blue-50 sm:px-8"><ArrowDownToLine size={17} />Close day{stillWithRiders > 0 && <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs">{ridersOutside} {ridersOutside === 1 ? "rider has" : "riders have"} goods outside</span>}</Link></section>
    {showingStaleData ? <StaleDataNotice onRetry={retryHome} /> : (data.error || metricError) && <div className="mt-5"><ActionFeedback kind="error" message={data.error || metricError} details={data.error ? data.errorDetail || undefined : metricErrorDetail || undefined} onDismiss={data.error ? data.dismissError : () => setMetricError("")} actionLabel="Try again" onAction={data.error ? () => void data.refreshOnline().catch(() => {}) : () => setMetricRefreshKey((key) => key + 1)} /></div>}
    <section className="mt-7 rounded-2xl border border-border bg-white p-5"><h2>Today</h2><div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-5"><div><p>Received today</p><p>{formatQuantity(received)}</p></div><div><p>Went out today</p><p>{formatQuantity(dispatched)}</p></div><div><p>Came back today</p><p>{formatQuantity(returnedToday)}</p></div><div><p>Delivered today</p><p>{riderBalanceConfirmed ? formatQuantity(deliveredToday) : "Cannot confirm deliveries"}</p></div><div><p>Still with riders</p><p>{riderBalanceConfirmed ? formatQuantity(stillWithRiders) : "Cannot confirm what is still out"}</p></div></div></section><section className="mt-4 rounded-2xl border border-border bg-white p-5"><h2>On hand</h2><p className="mt-1 text-xs text-muted">Across all clients · {homeClientCount} {homeClientCount === 1 ? "client" : "clients"}</p><div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">{totalsByUnit.length ? totalsByUnit.map(([unit, total]) => <p key={unit}>{formatQuantity(total)} {unit}</p>) : <p>0</p>}</div></section>

    <div className="mt-7 grid gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(320px,0.9fr)]">
      <section className="overflow-hidden rounded-2xl border border-border bg-white shadow-[0_2px_10px_rgba(30,64,175,0.04)]">
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4 sm:px-6"><div><h2 className="font-semibold text-foreground">Low stock</h2><p className="mt-1 text-xs text-muted">At or below the low-stock alert</p></div><Link href="/stock" className="whitespace-nowrap text-sm font-semibold text-primary hover:text-primary-dark">View stock</Link></div>
        {lowStock.length ? <ul className="divide-y divide-border">{lowStock.slice(0, 8).map((item) => {
          const client = byClient.get(item.clientId);
          return <li key={item.id} className="flex items-center justify-between gap-4 px-5 py-3.5 sm:px-6"><div className="min-w-0"><p className="truncate text-sm font-semibold text-foreground">{item.name}</p><p className="mt-0.5 truncate text-xs text-muted">{client?.name ?? "Client"} · Low-stock alert at {formatQuantity(item.reorderLevel)}</p></div><span className="shrink-0 rounded-lg bg-amber-50 px-2.5 py-1.5 text-sm font-semibold text-warning">{formatQuantity(item.onHand)} {item.unit}</span></li>;
        })}</ul> : data.items.length === 0 ? <div className="px-6 py-10 text-center"><span className="mx-auto flex size-11 items-center justify-center rounded-xl bg-blue-50 text-primary"><Boxes size={21} /></span><p className="mt-3 text-sm font-semibold text-foreground">No products yet</p><p className="mt-1 text-xs text-muted">Add a client business and its products to get started.</p><Link href="/receive" className="mt-3 inline-flex min-h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark">Set up inventory</Link></div> : <div className="px-6 py-10 text-center"><span className="mx-auto flex size-11 items-center justify-center rounded-xl bg-blue-50 text-primary"><Check size={21} /></span><p className="mt-3 text-sm font-semibold text-foreground">Stock levels look good</p><p className="mt-1 text-xs text-muted">No items are at or below their low-stock alert.</p></div>}
      </section>

      <section className="overflow-hidden rounded-2xl border border-border bg-white shadow-[0_2px_10px_rgba(30,64,175,0.04)]">
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4 sm:px-6"><div><h2 className="font-semibold text-foreground">Recent movements</h2><p className="mt-1 text-xs text-muted">Latest recorded activity</p></div><Link href="/history" className="whitespace-nowrap text-sm font-semibold text-primary hover:text-primary-dark">View history</Link></div>
        {shownRecent.length ? <ul className="divide-y divide-border">{shownRecent.map((movement) => {
          const item = byItem.get(movement.itemId);
          const client = item ? byClient.get(item.clientId) : undefined;
          const impact = signedQty(movement);
          return <li key={movement.id} className="flex items-center gap-3 px-5 py-4 sm:px-6"><span className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${impact >= 0 ? "bg-blue-50 text-primary" : "bg-slate-100 text-slate-700"}`}>{movement.type === "in" ? <ArrowDownToLine size={17} /> : movement.type === "out" ? <ArrowUpFromLine size={17} /> : <ArrowLeftRight size={17} />}</span><div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-foreground">{client?.name ?? "Inventory movement"}</p><p className="mt-0.5 truncate text-xs text-muted">{movementLabel(movement.type)} {formatQuantity(Math.abs(impact))} {item?.unit ?? "pieces"}{(movement.type === "out" || movement.type === "return") && movement.riderId ? " | Rider " + (byRider.get(movement.riderId)?.name ?? "unknown") : ""} | {new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(movementEntryTime(movement)))}</p></div><span className={`whitespace-nowrap text-sm font-semibold ${impact >= 0 ? "text-primary" : "text-slate-700"}`}>{impact > 0 ? "+" : ""}{formatQuantity(impact)}</span></li>;
        })}</ul> : <div className="px-6 py-9 text-center"><p className="text-sm text-muted">No movements recorded yet.</p><Link href="/record" className="mt-3 inline-flex min-h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark">Record your first movement</Link></div>}
      </section>
    </div>
    {data.loading && <p className="mt-5 text-center text-xs text-muted">Loading your latest stock…</p>}
  </>;
}

type DailyRow = ReturnType<typeof buildDailyReportRows>[number];

const reportColumns: ExportColumn[] = [
  { key: "item", header: "Item", width: 38 },
  { key: "opening", header: "Opening", width: 15 },
  { key: "in", header: "In", width: 14 },
  { key: "out", header: "Out", width: 14 },
  { key: "returned", header: "Returned", width: 14 },
  { key: "delivered", header: "Delivered", width: 14 },
  { key: "adjusted", header: "Adjusted", width: 14 },
  { key: "closing", header: "Closing", width: 19 },
];

function dailyReportGroups(rows: DailyRow[]): ExportGroup[] {
  const grouped = new Map<string, ExportRow[]>();
  for (const row of rows) {
    const data = grouped.get(row.clientName) ?? [];
    data.push({ item: `${row.itemName} (${row.unit})`, opening: row.opening, in: row.in, out: row.out, returned: row.returned, delivered: row.delivered, adjusted: row.adjusted, closing: row.closing });
    grouped.set(row.clientName, data);
  }
  for (const [clientName, reportRows] of grouped) {
    grouped.set(clientName, [...reportRows, {
      item: "Totals",
      opening: reportRows.reduce((sum, row) => sum + Number(row.opening), 0),
      in: reportRows.reduce((sum, row) => sum + Number(row.in), 0),
      out: reportRows.reduce((sum, row) => sum + Number(row.out), 0),
      returned: reportRows.reduce((sum, row) => sum + Number(row.returned), 0),
      delivered: reportRows.reduce((sum, row) => sum + Number(row.delivered), 0),
      adjusted: reportRows.reduce((sum, row) => sum + Number(row.adjusted), 0),
      closing: reportRows.reduce((sum, row) => sum + Number(row.closing), 0),
    }]);
  }
  return [...grouped.entries()].map(([name, groupedRows]) => ({ name, rows: groupedRows }));
}

function DailyReports({ data }: { data: InventoryData }) {
  const { clients, items, online, supabase, workspaceId, invalidateSession, sessionInvalid } = data;
  const [date, setDate] = useState(() => localDateInput(new Date()));
  const [clientFilter, setClientFilter] = useState("");
  const [rows, setRows] = useState<DailyRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [reportError, setReportError] = useState("");
  const [reportErrorDetail, setReportErrorDetail] = useState("");
  const [requestKey, setRequestKey] = useState(0);
  const reportQuery = useRef("");

  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (!workspaceId) return;
      const signature = `${workspaceId}:${date}:${clientFilter}`;
      if (reportQuery.current !== signature) {
        reportQuery.current = signature;
        setRows([]);
      }
      if (!online) {
        setReportError("Connect to load this report.");
        return;
      }
      setLoading(true);
      setReportError("");
      setReportErrorDetail("");
      try {
        await requireActiveSession(supabase);
        const movements: DailyMovement[] = [];
        const deliveries: DailyDelivery[] = [];
        const dayAfter = new Date(`${date}T00:00:00.000Z`);
        dayAfter.setUTCDate(dayAfter.getUTCDate() + 1);
        const movementRows = await fetchAllPages(supabase.from("movement_entry_times").select("item_id,type,qty,entry_time")
            .eq("workspace_id", workspaceId).lt("entry_time", dayAfter.toISOString())
            .order("entry_time", { ascending: true })
        );
        movements.push(...movementRows.map((row) => ({
            itemId: row.item_id,
            type: row.type as DailyMovement["type"],
            qty: Number(row.qty),
            createdAt: row.entry_time,
          })));
        const deliveryRows = await fetchAllPages(supabase.from("dispatch_delivery_entry_times").select("item_id,qty_delta,entry_time")
            .eq("workspace_id", workspaceId).gte("entry_time", `${date}T00:00:00.000Z`).lt("entry_time", dayAfter.toISOString())
        );
        deliveries.push(...deliveryRows.map((row) => ({ itemId: row.item_id, qtyDelta: Number(row.qty_delta), createdAt: row.entry_time })));
        const clientNames = new Map(clients.map((client) => [client.id, client.name]));
        const products: DailyReportProduct[] = items
          .filter((item) => !clientFilter || item.clientId === clientFilter)
          .map((item) => ({
            workspaceId: item.workspaceId,
            clientId: item.clientId,
            clientName: clientNames.get(item.clientId) ?? "Client",
            itemId: item.id,
            itemName: item.name,
            unit: item.unit,
          }));
        if (alive) setRows(buildDailyReportRows(products, movements, date, deliveries));
      } catch (error) {
        if (alive) {
          if (invalidateSession(error) || sessionInvalid) {
            setReportError("Please sign in again.");
            setReportErrorDetail(formatErrorDetails(error));
          } else {
            setReportError("Couldn't load this report. Check your connection and try again.");
            setReportErrorDetail(formatErrorDetails(error));
          }
        }
      } finally {
        if (alive) setLoading(false);
      }
    };
    void load();
    return () => { alive = false; };
  }, [clientFilter, clients, date, invalidateSession, items, online, requestKey, sessionInvalid, supabase, workspaceId]);

  const groups = useMemo(() => dailyReportGroups(rows), [rows]);
  const showingStaleData = rows.length > 0 && (data.refreshFailed || Boolean(reportError && !sessionInvalid));
  const retryReport = () => {
    if (data.refreshFailed) void data.refreshOnline().catch(() => {});
    if (reportError) setRequestKey((key) => key + 1);
  };
  const filename = `daily-closing-${date}${clientFilter ? `-${data.clients.find((client) => client.id === clientFilter)?.name ?? "client"}` : ""}`
    .toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-");

  return <>
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-sm font-medium text-primary">Reports</p><h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-[30px]">End-of-day summary</h1><p className="mt-1.5 text-sm text-muted">Opening, incoming, outgoing, returns, adjustments, and closing stock by client.</p></div><ExportButtons title="Daily closing report" subtitle={`Date: ${date}`} filename={filename} columns={reportColumns} groups={groups} disabled={loading || Boolean(reportError)} /></div>
    {showingStaleData ? <StaleDataNotice onRetry={retryReport} /> : data.error && <div className="mt-5"><ActionFeedback kind="error" message={data.error} details={data.errorDetail || undefined} onDismiss={data.dismissError} actionLabel="Try again" onAction={() => void data.refreshOnline().catch(() => {})} /></div>}
    <section className="mt-6 rounded-2xl border border-border bg-white p-4 shadow-[0_2px_10px_rgba(30,64,175,0.04)] sm:p-5">
      <div className="grid gap-3 sm:grid-cols-[220px_minmax(220px,1fr)_auto] sm:items-end">
        <div><label htmlFor="report-date" className="mb-2 block text-xs font-semibold uppercase tracking-wide text-muted">Report date</label><input id="report-date" type="date" autoComplete="off" value={date} onChange={(event) => setDate(event.target.value)} className="h-12 w-full rounded-xl border border-border px-3 text-sm outline-none focus:border-primary focus:ring-4 focus:ring-blue-100" /></div>
        <div><label htmlFor="report-client" className="mb-2 block text-xs font-semibold uppercase tracking-wide text-muted">Client <span className="font-normal normal-case">· optional</span></label><div className="relative"><select id="report-client" value={clientFilter} onChange={(event) => setClientFilter(event.target.value)} className="h-12 w-full appearance-none rounded-xl border border-border bg-white px-3 pr-9 text-sm outline-none focus:border-primary focus:ring-4 focus:ring-blue-100"><option value="">All clients</option>{data.clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}</select><ChevronDown size={17} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted" /></div></div>
        <button type="button" onClick={() => setRequestKey((key) => key + 1)} disabled={loading} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border px-4 text-sm font-semibold text-primary hover:bg-surface disabled:opacity-60">{loading ? <LoaderCircle size={16} className="animate-spin" /> : <Search size={16} />} Refresh</button>
      </div>
    </section>
    {reportError && !showingStaleData && <div className="mt-5"><ActionFeedback kind="error" message={reportError} details={reportErrorDetail || undefined} onDismiss={() => { setReportError(""); setReportErrorDetail(""); }} actionLabel="Try again" onAction={() => setRequestKey((key) => key + 1)} /></div>}
    <div className="mt-5 space-y-5">
      {groups.map((group) => {
        const clientRows = rows.filter((row) => row.clientName === group.name);
        const totalOpening = clientRows.reduce((sum, row) => sum + row.opening, 0);
        const totalIn = clientRows.reduce((sum, row) => sum + row.in, 0);
        const totalOut = clientRows.reduce((sum, row) => sum + row.out, 0);
        const totalReturned = clientRows.reduce((sum, row) => sum + row.returned, 0);
        const totalDelivered = clientRows.reduce((sum, row) => sum + row.delivered, 0);
        const totalAdjusted = clientRows.reduce((sum, row) => sum + row.adjusted, 0);
        const totalClosing = clientRows.reduce((sum, row) => sum + row.closing, 0);
        return <section key={group.name} className="overflow-hidden rounded-2xl border border-border bg-white shadow-[0_2px_10px_rgba(30,64,175,0.04)]">
          <div className="flex items-center justify-between gap-3 border-b border-border bg-surface px-4 py-4 sm:px-5"><div><h2 className="font-semibold text-primary-dark">{group.name}</h2><p className="mt-1 text-xs text-muted">{date} / {clientRows.length} {clientRows.length === 1 ? "item" : "items"}</p></div><span className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-primary-dark">Closing {formatQuantity(totalClosing)}</span></div>
          <div className="hidden overflow-x-auto md:block"><table className="w-full min-w-[900px] text-left text-sm"><thead className="bg-white text-xs uppercase tracking-wide text-muted"><tr>{["Item", "Opening", "In", "Out", "Returned", "Delivered", "Adjusted", "Closing"].map((header) => <th key={header} className="px-5 py-3 font-semibold">{header}</th>)}</tr></thead><tbody className="divide-y divide-border">{clientRows.map((row) => <tr key={row.itemId} className="hover:bg-slate-50"><td className="px-5 py-3.5"><p className="font-medium text-foreground">{row.itemName}</p><p className="mt-0.5 text-xs text-muted">{row.unit}</p></td><td className="px-5 py-3.5 text-slate-700">{formatQuantity(row.opening)}</td><td className="px-5 py-3.5 font-medium text-primary">{formatQuantity(row.in)}</td><td className="px-5 py-3.5 text-slate-700">{formatQuantity(row.out)}</td><td className="px-5 py-3.5 text-slate-700">{formatQuantity(row.returned)}</td><td className="px-5 py-3.5 text-slate-700">{formatQuantity(row.delivered)}</td><td className="px-5 py-3.5 text-slate-700">{formatQuantity(row.adjusted)}</td><td className="px-5 py-3.5 font-semibold text-foreground">{formatQuantity(row.closing)}</td></tr>)}</tbody><tfoot className="border-t border-border bg-surface font-semibold text-primary-dark"><tr><td className="px-5 py-3.5">Totals</td><td className="px-5 py-3.5">{formatQuantity(totalOpening)}</td><td className="px-5 py-3.5">{formatQuantity(totalIn)}</td><td className="px-5 py-3.5">{formatQuantity(totalOut)}</td><td className="px-5 py-3.5">{formatQuantity(totalReturned)}</td><td className="px-5 py-3.5">{formatQuantity(totalDelivered)}</td><td className="px-5 py-3.5">{formatQuantity(totalAdjusted)}</td><td className="px-5 py-3.5">{formatQuantity(totalClosing)}</td></tr></tfoot></table></div>
          <ul className="divide-y divide-border md:hidden">{clientRows.map((row) => <li key={row.itemId} className="px-4 py-4">
            <div className="min-w-0"><p className="truncate text-sm font-semibold text-foreground">{row.itemName}</p><p className="mt-1 text-xs text-muted">{row.unit}</p></div>
            <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-3"><div><p className="text-[10px] font-medium text-muted">Opening</p><p className="mt-1 text-sm font-semibold text-foreground">{formatQuantity(row.opening)}</p></div><div><p className="text-[10px] font-medium text-muted">In</p><p className="mt-1 text-sm font-semibold text-primary">{formatQuantity(row.in)}</p></div><div><p className="text-[10px] font-medium text-muted">Out</p><p className="mt-1 text-sm font-semibold text-slate-700">{formatQuantity(row.out)}</p></div><div><p className="text-[10px] font-medium text-muted">Returned</p><p className="mt-1 text-sm font-semibold text-slate-700">{formatQuantity(row.returned)}</p></div><div><p className="text-[10px] font-medium text-muted">Delivered</p><p className="mt-1 text-sm font-semibold text-slate-700">{formatQuantity(row.delivered)}</p></div><div><p className="text-[10px] font-medium text-muted">Adjusted</p><p className="mt-1 text-sm font-semibold text-slate-700">{formatQuantity(row.adjusted)}</p></div><div><p className="text-[10px] font-medium text-muted">Closing</p><p className="mt-1 text-sm font-semibold text-foreground">{formatQuantity(row.closing)}</p></div></div>
          </li>)}<li className="bg-surface px-4 py-4"><p className="mb-3 text-sm font-semibold text-primary-dark">Totals</p><div className="grid grid-cols-3 gap-2"><div><p className="text-[10px] font-medium text-muted">Opening</p><p className="mt-1 text-sm font-semibold text-foreground">{formatQuantity(totalOpening)}</p></div><div><p className="text-[10px] font-medium text-muted">In</p><p className="mt-1 text-sm font-semibold text-primary">{formatQuantity(totalIn)}</p></div><div><p className="text-[10px] font-medium text-muted">Out</p><p className="mt-1 text-sm font-semibold text-slate-700">{formatQuantity(totalOut)}</p></div><div><p className="text-[10px] font-medium text-muted">Returned</p><p className="mt-1 text-sm font-semibold text-slate-700">{formatQuantity(totalReturned)}</p></div><div><p className="text-[10px] font-medium text-muted">Delivered</p><p className="mt-1 text-sm font-semibold text-slate-700">{formatQuantity(totalDelivered)}</p></div><div><p className="text-[10px] font-medium text-muted">Adjusted</p><p className="mt-1 text-sm font-semibold text-slate-700">{formatQuantity(totalAdjusted)}</p></div><div><p className="text-[10px] font-medium text-muted">Closing</p><p className="mt-1 text-sm font-semibold text-foreground">{formatQuantity(totalClosing)}</p></div></div></li></ul>
        </section>;
      })}
    </div>
    {!loading && !groups.length && !reportError && !data.items.length && <div className="mt-5 rounded-2xl border border-border bg-white px-6 py-14 text-center"><Boxes size={28} className="mx-auto text-primary" /><p className="mt-3 text-sm font-semibold text-foreground">Set up your inventory first</p><p className="mt-1 text-sm text-muted">Add a client business and its products, then record movements.</p><Link href="/record" className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark">Set up inventory</Link></div>}
    {loading && <p className="mt-5 flex items-center justify-center gap-2 text-sm text-muted"><LoaderCircle size={16} className="animate-spin" /> Preparing your daily report…</p>}
  </>;
}

function StockBrowser({ data }: { data: InventoryData }) {
  const [clientFilter, setClientFilter] = useState("");
  const [query, setQuery] = useState("");
  const [editingItemId, setEditingItemId] = useState("");
  const [itemNameDraft, setItemNameDraft] = useState("");
  const [unitDraft, setUnitDraft] = useState("");
  const [unitEditorError, setUnitEditorError] = useState("");
  const [levelDraft, setLevelDraft] = useState("");
  const [levelSaving, setLevelSaving] = useState(false);
  const [levelError, setLevelError] = useState("");
  const [levelErrorDetail, setLevelErrorDetail] = useState("");
  const [levelErrorFieldId, setLevelErrorFieldId] = useState<string | undefined>();
  const [levelMessage, setLevelMessage] = useState("");
  const [catalogActionError, setCatalogActionError] = useState("");
  const [addingForClient, setAddingForClient] = useState("");
  const [newProductName, setNewProductName] = useState("");
  const [newProductUnit, setNewProductUnit] = useState("");
  const [newProductCode, setNewProductCode] = useState("");
  const [newProductReorderLevel, setNewProductReorderLevel] = useState("5");
  const [newProductUnitError, setNewProductUnitError] = useState("");
  const [savingNewProduct, setSavingNewProduct] = useState(false);
  const [productAdded, setProductAdded] = useState<{ clientId: string; clientName: string; itemId: string } | null>(null);
  const clientById = new Map(data.clients.map((client) => [client.id, client]));
  const filtered = data.items.filter((item) => {
    if (clientFilter && item.clientId !== clientFilter) return false;
    const text = query.trim().toLowerCase();
    return !text || item.name.toLowerCase().includes(text) || (item.sku ?? "").toLowerCase().includes(text) || (clientById.get(item.clientId)?.name ?? "").toLowerCase().includes(text);
  }).sort((a, b) => (clientById.get(a.clientId)?.name ?? "").localeCompare(clientById.get(b.clientId)?.name ?? "") || a.name.localeCompare(b.name));
  const clientCount = new Set(filtered.map((item) => item.clientId)).size;
  const stockAsOf = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", year: "numeric" }).format(new Date());

  async function saveItemDetails(item: CachedItem) {
    const name = itemNameDraft.trim();
    if (!name) {
      setLevelError("Enter a product name."); setLevelErrorFieldId(`item-name-${item.id}`);
      return;
    }
    const unitError = validateUnitLabel(unitDraft);
    if (unitError) {
      setUnitEditorError(unitError);
      setLevelError(unitError);
      setLevelErrorFieldId(`item-unit-${item.id}`);
      return;
    }
    const level = Number(levelDraft);
    if (levelDraft.trim() === "" || !Number.isInteger(level) || level < 0) {
      setLevelError("Enter a whole number of zero or more."); setLevelErrorFieldId(`reorder-level-${item.id}`);
      return;
    }
    if (!data.online || !navigator.onLine) {
      setLevelError("You’re offline. Try again when you’re back online.");
      return;
    }
    setLevelSaving(true);
    setLevelError("");
    setLevelErrorDetail("");
    setLevelErrorFieldId(undefined);
    setUnitEditorError("");
    setLevelMessage("");
    try {
      const { error } = await data.supabase.from("items")
        .update({ name, unit: unitDraft.trim(), reorder_level: level })
        .eq("id", item.id)
        .eq("workspace_id", item.workspaceId)
        .select("id")
        .single();
      if (error) throw error;
      await inventoryDb.items.update(item.id, { name, unit: unitDraft.trim(), reorderLevel: level });
      await data.refreshLocal(data.workspaceId);
      setEditingItemId("");
      setLevelMessage(`Saved changes to ${name}. Stock quantities were not changed.`);
      playActionFeedback();
    } catch (error) {
      if (data.invalidateSession(error)) {
        setLevelError("Please sign in again."); setLevelErrorDetail(formatErrorDetails(error));
      } else {
        setLevelError("Couldn't save this product. Check the details and try again.");
        setLevelErrorDetail(formatErrorDetails(error));
      }
    } finally {
      setLevelSaving(false);
    }
  }

  function toggleItemEditor(item: CachedItem) {
    const open = editingItemId !== item.id;
    setEditingItemId(open ? item.id : "");
    setItemNameDraft(item.name);
    setUnitDraft(item.unit);
    setLevelDraft(String(item.reorderLevel));
    setUnitEditorError("");
    setLevelError("");
    setLevelMessage("");
  }

  async function addProduct(clientId: string) {
    if (addingForClient === clientId) { setAddingForClient(""); return; }
    setAddingForClient(clientId); setNewProductName(""); setNewProductUnit(""); setNewProductCode(""); setNewProductReorderLevel("5"); setNewProductUnitError(""); setCatalogActionError(""); setProductAdded(null);
  }

  async function saveNewProduct(clientId: string) {
    const name = newProductName.trim(); const unit = newProductUnit.trim();
    const unitError = validateUnitLabel(unit);
    if (!name) { setCatalogActionError("Enter a product name."); return; }
    if (unitError) { setNewProductUnitError(unitError); setCatalogActionError(unitError); return; }
    const reorderLevel = Number(newProductReorderLevel);
    if (!Number.isInteger(reorderLevel) || reorderLevel < 0) { setCatalogActionError("Enter a whole number of zero or more."); return; }
    if (!data.online || !navigator.onLine) { setCatalogActionError("Connect to the internet to save a new product."); return; }
    setSavingNewProduct(true); setCatalogActionError("");
    try {
      const { data: row, error } = await data.supabase.from("items").insert({ workspace_id: data.workspaceId, client_id: clientId, name, unit, sku: newProductCode.trim() || null, reorder_level: reorderLevel }).select("id,workspace_id,client_id,name,sku,unit,reorder_level").single();
      if (error) throw error;
      const item: CachedItem = { id: row.id, workspaceId: row.workspace_id, clientId: row.client_id, name: row.name, sku: row.sku, unit: row.unit, reorderLevel: Number(row.reorder_level), onHand: 0 };
      await inventoryDb.items.put(item);
      await data.refreshOnline();
      setProductAdded({ clientId, clientName: clientById.get(clientId)?.name ?? "Client", itemId: item.id });
      setAddingForClient("");
      window.dispatchEvent(new Event("sj-inventory-updated"));
    } catch (cause) { setCatalogActionError(formatErrorDetails(cause)); }
    finally { setSavingNewProduct(false); }
  }

  function renderAddProductPanel(clientId: string) {
    if (addingForClient !== clientId) return null;
    const unitChoices = ["pieces", "bags", "cartons", "rolls"];
    return <div role="region" aria-label="Add product" className="fixed inset-x-0 bottom-0 z-40 max-h-[90dvh] overflow-y-auto rounded-t-2xl border border-border bg-white p-4 shadow-2xl sm:static sm:mt-3 sm:max-h-none sm:rounded-xl sm:p-4 sm:shadow-none">
      <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 sm:hidden" />
      <div className="space-y-4">
        <div><label htmlFor={`stock-product-name-${clientId}`} className="mb-1 block text-sm font-semibold">Product name</label><input id={`stock-product-name-${clientId}`} autoComplete="off" value={newProductName} onChange={(event) => setNewProductName(event.target.value)} className="h-12 w-full rounded-lg border border-border px-3 text-base" /></div>
        <div><label htmlFor={`stock-product-unit-${clientId}`} className="mb-2 block text-sm font-semibold">Unit</label><div className="mb-2 flex flex-wrap gap-2">{unitChoices.map((unit) => <button key={unit} type="button" onClick={() => { setNewProductUnit(unit); setNewProductUnitError(""); }} className={`min-h-11 rounded-lg border px-3 text-sm font-medium ${newProductUnit === unit ? "border-primary bg-blue-50 text-primary" : "border-border bg-white"}`}>{unit}</button>)}</div><input id={`stock-product-unit-${clientId}`} autoComplete="off" maxLength={UNIT_LABEL_MAX_LENGTH} value={newProductUnit} onChange={(event) => { setNewProductUnit(event.target.value); setNewProductUnitError(""); }} aria-invalid={Boolean(newProductUnitError)} placeholder="Or type a unit" className="h-12 w-full rounded-lg border border-border px-3 text-base" />{newProductUnitError && <p role="alert" className="mt-1 text-sm text-error">{newProductUnitError}</p>}</div>
        <div><label className="mb-2 block text-sm font-semibold">Low-stock alert</label><div className="grid grid-cols-[48px_minmax(0,1fr)_48px] gap-2"><button type="button" aria-label="Decrease low-stock alert" onClick={() => setNewProductReorderLevel(String(Math.max(0, Number(newProductReorderLevel || 0) - 1)))} className="min-h-12 rounded-lg border border-border">−</button><input aria-label="Low-stock alert quantity" type="number" min="0" step="1" value={newProductReorderLevel} onChange={(event) => setNewProductReorderLevel(event.target.value)} className="h-12 w-full rounded-lg border border-border px-3 text-center" /><button type="button" aria-label="Increase low-stock alert" onClick={() => setNewProductReorderLevel(String(Number(newProductReorderLevel || 0) + 1))} className="min-h-12 rounded-lg border border-border">+</button></div></div>
        <details><summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-primary">More options</summary><div className="pt-2"><label htmlFor={`stock-product-code-${clientId}`} className="mb-1 block text-sm font-medium">Product code</label><input id={`stock-product-code-${clientId}`} autoComplete="off" value={newProductCode} onChange={(event) => setNewProductCode(event.target.value)} className="h-12 w-full rounded-lg border border-border px-3" /></div></details>
        {catalogActionError && <ActionFeedback kind="error" message={catalogActionError} onDismiss={() => setCatalogActionError("")} />}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={() => setAddingForClient("")} className="min-h-12 rounded-lg px-4 text-sm font-medium text-muted">Cancel</button><button type="button" disabled={savingNewProduct} onClick={() => void saveNewProduct(clientId)} className="min-h-12 rounded-lg bg-primary px-4 text-sm font-semibold text-white disabled:opacity-50">{savingNewProduct ? "Saving…" : "Save product"}</button></div>
      </div>
    </div>;
  }

  function renderItemEditor(item: CachedItem) {
    if (editingItemId !== item.id) return null;
    return <form onSubmit={(event) => { event.preventDefault(); void saveItemDetails(item); }} className="rounded-xl border border-border bg-slate-50 p-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label htmlFor={`item-name-${item.id}`} className="block text-xs font-semibold text-foreground">Item name</label>
          <input id={`item-name-${item.id}`} autoComplete="off" value={itemNameDraft} onChange={(event) => { setItemNameDraft(event.target.value); setLevelError(""); }} maxLength={120} className="mt-1 h-10 w-full rounded-lg border border-border bg-white px-3 text-sm outline-none focus:border-primary focus:ring-4 focus:ring-blue-100" />
        </div>
        <div>
          <label htmlFor={`item-unit-${item.id}`} className="block text-xs font-semibold text-foreground">Unit</label>
          <input id={`item-unit-${item.id}`} autoComplete="off" value={unitDraft} onChange={(event) => { setUnitDraft(event.target.value); setUnitEditorError(""); }} maxLength={UNIT_LABEL_MAX_LENGTH} placeholder="e.g. pieces, bags, cartons" aria-invalid={Boolean(unitEditorError)} aria-describedby={`item-unit-hint-${item.id} item-unit-error-${item.id}`} className="mt-1 h-10 w-full rounded-lg border border-border bg-white px-3 text-sm outline-none focus:border-primary focus:ring-4 focus:ring-blue-100" />
          <p id={`item-unit-hint-${item.id}`} className="mt-1 text-[11px] text-muted">The label for counting this product. Enter quantities elsewhere.</p>
          {unitEditorError && <p id={`item-unit-error-${item.id}`} role="alert" className="mt-1 text-xs text-error">{unitEditorError}</p>}
        </div>
        <div>
          <label htmlFor={`reorder-level-${item.id}`} className="block text-xs font-semibold text-foreground">Low-stock alert quantity</label>
          <input id={`reorder-level-${item.id}`} type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" value={levelDraft} onChange={(event) => { const next = event.target.value; if (next === "" || /^\d+$/.test(next)) setLevelDraft(next); setLevelError(""); }} className="mt-1 h-10 w-full rounded-lg border border-border bg-white px-3 text-sm outline-none focus:border-primary focus:ring-4 focus:ring-blue-100" />
          <p className="mt-1 text-[11px] text-muted">Show Low when on hand reaches or falls below this amount.</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="submit" disabled={levelSaving} title={levelSaving ? "Saving changes�" : undefined} className="min-h-10 rounded-lg bg-primary px-4 text-xs font-semibold text-white hover:bg-primary-dark disabled:opacity-60">{levelSaving ? "Saving..." : "Save item"}</button>
        <button type="button" onClick={() => setEditingItemId("")} disabled={levelSaving} className="min-h-10 rounded-lg px-3 text-xs font-semibold text-muted hover:bg-white">Cancel</button>
      </div>
      {levelError && <div className="mt-2"><ActionFeedback kind="error" message={levelError} details={levelErrorDetail || undefined} fieldId={levelErrorFieldId} onDismiss={() => { setLevelError(""); setLevelErrorDetail(""); setLevelErrorFieldId(undefined); }} /></div>}
    </form>;
  }

  return <>
    <div><p className="text-sm font-medium text-primary">Inventory</p><h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-[30px]">Stock</h1><p className="mt-1.5 text-sm text-muted">{stockAsOf} · {filtered.length} {filtered.length === 1 ? "item" : "items"} across {clientCount} {clientCount === 1 ? "client" : "clients"}</p></div>
    <div className="mt-5 flex flex-wrap gap-3"><Link href="/receive" className="inline-flex min-h-14 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-dark"><ArrowDownToLine size={18} /> Receive goods</Link></div>
    {productAdded && <div role="status" className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">Product added. Stock is 0 until you receive goods. <Link href={`/receive?clientId=${encodeURIComponent(productAdded.clientId)}&itemId=${encodeURIComponent(productAdded.itemId)}`} className="ml-1 font-semibold underline">Receive goods for it</Link></div>}
    {data.error && <div className="mt-5"><ActionFeedback kind="error" message={data.error} details={data.errorDetail || undefined} onDismiss={data.dismissError} actionLabel="Try again" onAction={() => void data.refreshOnline()} /></div>}
    <section className="mt-5 flex flex-col gap-3 rounded-2xl border border-border bg-white p-4 shadow-[0_2px_10px_rgba(30,64,175,0.04)] sm:p-5 md:flex-row md:items-center">
      <div className="relative min-w-0 md:flex-1"><Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" /><input autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search items..." aria-label="Search items" className="h-12 w-full rounded-xl border border-border pl-11 pr-4 text-sm outline-none focus:border-primary focus:ring-4 focus:ring-blue-100" /></div>
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:-mx-5 sm:px-5 md:mx-0 md:max-w-[62%] md:px-0" aria-label="Filter stock by client">
        <button type="button" aria-pressed={!clientFilter} onClick={() => setClientFilter("")} className={`min-h-10 shrink-0 rounded-full px-4 text-sm font-semibold transition ${!clientFilter ? "bg-primary text-white" : "bg-surface text-slate-700 hover:bg-blue-100"}`}>All clients</button>
      {data.clients.map((client) => <button key={client.id} type="button" aria-pressed={clientFilter === client.id} onClick={() => setClientFilter(client.id)} className={`min-h-10 shrink-0 rounded-full px-4 text-sm font-medium transition ${clientFilter === client.id ? "bg-primary text-white" : "bg-surface text-slate-700 hover:bg-blue-100"}`}>{client.name}</button>)}
      </div>
    </section>
    {levelMessage && <div className="mt-4"><ActionFeedback kind="success" message={levelMessage} onDismiss={() => setLevelMessage("")} /></div>}
    {filtered.length > 0 && <section className="mt-4 overflow-hidden rounded-2xl border border-border bg-white shadow-[0_2px_10px_rgba(30,64,175,0.04)]">
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full min-w-[680px] border-collapse text-left">
          <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500"><tr>
            <th scope="col" className="px-5 py-4">Item</th><th scope="col" className="px-5 py-4">Client</th><th scope="col" className="px-5 py-4">On hand</th><th scope="col" className="px-5 py-4">Status</th>
          </tr></thead>
          <tbody className="divide-y divide-border">{filtered.map((item, index) => {
            const client = clientById.get(item.clientId);
            const isLow = item.onHand <= item.reorderLevel;
            const editing = editingItemId === item.id;
            return <Fragment key={item.id}>
              {(index === 0 || filtered[index - 1].clientId !== item.clientId) && <><tr className="bg-slate-50"><td colSpan={4} className="px-5 py-3 text-sm font-semibold text-primary-dark"><div className="flex items-center justify-between">{client?.name ?? "Client"}<button type="button" onClick={() => client && void addProduct(client.id)} className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-primary px-4 text-sm font-semibold text-primary"><Plus size={16} />Add product</button></div></td></tr>{client && addingForClient === client.id && <tr><td colSpan={4} className="px-4 pb-3">{renderAddProductPanel(client.id)}</td></tr>}</>}
              <tr>
                <td className="px-5 py-4"><p className="font-semibold text-foreground">{item.name}</p>{item.sku && <p className="mt-1 text-xs text-muted">SKU {item.sku}</p>}</td>
                <td className="px-5 py-4 text-sm text-muted">{client?.name ?? "Client"}</td>
                <td className="px-5 py-4 text-sm font-semibold text-foreground">{formatQuantity(item.onHand)} <span className="font-normal text-muted">{item.unit}</span></td>
                <td className="px-5 py-4"><div className="flex flex-col items-start gap-1.5">
                  <span className={`inline-flex min-w-24 rounded-full px-3 py-1 text-xs font-semibold ${isLow ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}`}>{isLow ? "Low" : "In stock"}</span>
                  <button type="button" onClick={() => toggleItemEditor(item)} className="min-h-8 rounded-lg px-2 text-xs font-semibold text-primary hover:bg-surface">{editing ? "Cancel" : "Edit item"}</button>
                </div></td>
              </tr>
              {editing && <tr><td colSpan={4} className="px-5 pb-4">{renderItemEditor(item)}</td></tr>}
            </Fragment>;
          })}</tbody>
        </table>
      </div>
      <ul className="divide-y divide-border md:hidden">{filtered.map((item, index) => {
        const client = clientById.get(item.clientId);
        const isLow = item.onHand <= item.reorderLevel;
        const editing = editingItemId === item.id;
        return <Fragment key={item.id}>{(index === 0 || filtered[index - 1].clientId !== item.clientId) && <li className="bg-slate-50 px-4 py-2 text-sm font-semibold text-primary-dark"><div className="flex items-center justify-between">{client?.name ?? "Client"}<button type="button" onClick={() => client && void addProduct(client.id)} className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-primary px-3 text-sm font-semibold text-primary"><Plus size={15} />Add product</button></div>{client && renderAddProductPanel(client.id)}</li>}<li className="px-4 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0"><p className="truncate text-sm font-semibold text-foreground">{item.name}</p><p className="mt-1 truncate text-xs text-muted">{client?.name ?? "Client"}{item.sku ? ` · ${item.sku}` : ""}</p></div>
            <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${isLow ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}`}>{isLow ? "Low" : "In stock"}</span>
          </div>
          <div className="mt-3 flex items-center justify-between gap-3"><p className="text-base font-semibold text-foreground">{formatQuantity(item.onHand)} <span className="text-xs font-medium text-muted">{item.unit}</span></p><button type="button" onClick={() => toggleItemEditor(item)} className="min-h-9 rounded-lg px-3 text-xs font-semibold text-primary hover:bg-surface">{editing ? "Cancel" : "Edit item"}</button></div>
          {editing && <div className="mt-3">{renderItemEditor(item)}</div>}
        </li></Fragment>;
      })}</ul>
    </section>}
    {!data.loading && !filtered.length && <div className="mt-4 rounded-2xl border border-border bg-white px-6 py-12 text-center"><Boxes size={27} className="mx-auto text-primary" /><p className="mt-3 text-sm font-semibold text-foreground">{data.items.length ? "No products found" : "Your inventory is ready to set up"}</p><p className="mt-1 text-sm text-muted">{data.items.length ? "Try another search or client." : "Add a client business and its first products to start tracking stock."}</p>{!data.items.length && <Link href="/receive" className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark">Receive goods</Link>}</div>}
    {data.loading && <p className="mt-5 text-center text-xs text-muted">Loading your stock…</p>}
  </>;
}

function MovementHistory({ data }: { data: InventoryData }) {
  const { movements, online, supabase, workspaceId, invalidateSession, sessionInvalid } = data;
  const [clientFilter, setClientFilter] = useState("");
  const [itemFilter, setItemFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [dateFilterOpen, setDateFilterOpen] = useState(false);
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<MovementRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [historyErrorDetail, setHistoryErrorDetail] = useState("");
  const [historyRequestKey, setHistoryRequestKey] = useState(0);
  const movementsRef = useRef(movements);
  movementsRef.current = movements;
  const [filtersClearedMessage, setFiltersClearedMessage] = useState("");
  const [correcting, setCorrecting] = useState<MovementRow | null>(null);
  const [goodsNeverLeft, setGoodsNeverLeft] = useState(false);
  const [adjustQty, setAdjustQty] = useState("");
  const [reason, setReason] = useState("");
  const [correctingBusy, setCorrectingBusy] = useState(false);
  const [correctError, setCorrectError] = useState("");
  const [correctErrorDetail, setCorrectErrorDetail] = useState("");
  const [correctErrorFieldId, setCorrectErrorFieldId] = useState<string | undefined>();
  const [correctMessage, setCorrectMessage] = useState("");
  const [correctMessageKind, setCorrectMessageKind] = useState<"success" | "offline">("success");
  const [queueCount, setQueueCount] = useState(0);
  const itemById = new Map(data.items.map((item) => [item.id, item]));
  const clientById = new Map(data.clients.map((client) => [client.id, client]));
  const riderById = new Map(data.riders.map((rider) => [rider.id, rider]));
  const wasCorrected = (row: MovementRow) => rows.some((candidate) => {
    const isLinked = candidate.type === "adjust" && (candidate.correctsMovementId === row.id || (!candidate.correctsMovementId && correctionTargetId(candidate.note) === row.id));
    const settled = row.type === "out" ? rows.filter((entry) =>
      (entry.type === "return" && entry.sourceMovementId === row.id) ||
      (entry.type === "adjust" && entry.qty > 0 && (entry.correctsMovementId === row.id || entry.note?.endsWith(`\n[correction:${row.id}]`))),
    ).reduce((sum, entry) => sum + entry.qty, 0) : 0;
    return isLinked && correctionMatchesSource(row, candidate, settled);
  });
  const outStillWithRider = (row: MovementRow) => row.qty - rows.filter((entry) =>
    (entry.type === "return" && entry.sourceMovementId === row.id) ||
    (entry.type === "adjust" && entry.cancelsDispatch && entry.correctsMovementId === row.id),
  ).reduce((sum, entry) => sum + entry.qty, 0);
  const clientItems = data.items.filter((item) => !clientFilter || item.clientId === clientFilter);
  const historyExportColumns: ExportColumn[] = [
    { key: "date", header: "Date", width: 16 },
    { key: "item", header: "Item", width: 22 },
    { key: "type", header: "Type", width: 9 },
    { key: "rider", header: "Rider", width: 16 },
    { key: "quantity", header: "Quantity", width: 13 },
    { key: "reference", header: "Reference", width: 12 },
    { key: "destination", header: "Destination", width: 12 },
    { key: "note", header: "Note / reason", width: 16 },
  ];

  useEffect(() => {
    let active = true;
    const load = async () => {
      setFetching(true);
      setHistoryError("");
      setHistoryErrorDetail("");
      try {
        let fetched: MovementRow[] = [];
        let nextHasMore = false;
        if (online && workspaceId) {
          await requireActiveSession(supabase);
          let query = supabase.from("movement_entry_times")
            .select("id,workspace_id,item_id,user_id,type,qty,reference,destination,note,created_at,device_time,rider_id,run_id,source_movement_id,corrects_movement_id,cancels_dispatch,entry_time")
            .eq("workspace_id", workspaceId)
            .order("entry_time", { ascending: false }).order("id");
          if (itemFilter) query = query.eq("item_id", itemFilter);
          if (typeFilter) query = query.eq("type", typeFilter);
          if (fromDate) query = query.gte("created_at", dateStart(fromDate));
          if (toDate) query = query.lt("created_at", dateAfterEnd(toDate));
          const remote = await query.range(page * 100, page * 100 + 99);
          if (remote.error) throw remote.error;
          fetched = remote.data.map((row) => ({
            id: row.id, workspaceId: row.workspace_id, itemId: row.item_id, userId: row.user_id,
            type: row.type as MovementType, qty: Number(row.qty), reference: row.reference, destination: row.destination,
            note: row.note, createdAt: row.created_at, deviceTime: row.entry_time ?? row.device_time, riderId: row.rider_id, runId: row.run_id, sourceMovementId: row.source_movement_id, correctsMovementId: row.corrects_movement_id, cancelsDispatch: row.cancels_dispatch, syncStatus: "synced", includedInBase: true,
          }));
          nextHasMore = remote.data.length === 100;
          await inventoryDb.movements.bulkPut(fetched as LocalMovement[]);
        } else {
          fetched = movementsRef.current;
          nextHasMore = false;
        }
        const queued = movementsRef.current.filter((movement) => movement.syncStatus !== "synced");
        const ids = new Set(fetched.map((row) => row.id));
        fetched = [...fetched, ...queued.filter((row) => !ids.has(row.id))]
          .sort(compareMovementEntryTime);
        if (active) {
          setRows((current) => {
            if (page === 0) return fetched;
            const existingIds = new Set(current.map((row) => row.id));
            return [...current, ...fetched.filter((row) => !existingIds.has(row.id))]
              .sort(compareMovementEntryTime);
          });
          setHasMore(nextHasMore);
          setQueueCount(queued.filter((row) => row.syncStatus !== "synced").length);
        }
      } catch (error) {
        if (active) {
          if (invalidateSession(error) || sessionInvalid) {
            setHistoryError("Please sign in again.");
            setHistoryErrorDetail(formatErrorDetails(error));
            setRows([]);
          } else {
            setHistoryError("Couldn’t load the latest history. Showing saved entries from this phone.");
            setHistoryErrorDetail(formatErrorDetails(error));
            setRows((current) => current.length ? current : [...movementsRef.current].sort(compareMovementEntryTime));
          }
          setHasMore(false);
        }
      } finally {
        if (active) setFetching(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [fromDate, historyRequestKey, invalidateSession, itemFilter, online, page, sessionInvalid, supabase, toDate, typeFilter, workspaceId]);

  useEffect(() => {
    const refreshHistory = () => setHistoryRequestKey((key) => key + 1);
    window.addEventListener("focus", refreshHistory);
    window.addEventListener("online", refreshHistory);
    return () => {
      window.removeEventListener("focus", refreshHistory);
      window.removeEventListener("online", refreshHistory);
    };
  }, []);

  const visibleRows = rows.filter((row) => {
    const item = itemById.get(row.itemId);
    if (clientFilter && item?.clientId !== clientFilter) return false;
    if (itemFilter && row.itemId !== itemFilter) return false;
    if (typeFilter && row.type !== typeFilter) return false;
    if (fromDate && new Date(row.createdAt) < new Date(dateStart(fromDate))) return false;
    if (toDate && new Date(row.createdAt) >= new Date(dateAfterEnd(toDate))) return false;
    return true;
  });
  const showingStaleData = visibleRows.length > 0 && (data.refreshFailed || Boolean(historyError && !sessionInvalid));
  const retryHistory = () => {
    if (data.refreshFailed) void data.refreshOnline().catch(() => {});
    if (historyError) setHistoryRequestKey((key) => key + 1);
  };

  function toHistoryExportGroups(sourceRows: MovementRow[]): ExportGroup[] {
    const matching = sourceRows.filter((row) => {
      const item = itemById.get(row.itemId);
      if (clientFilter && item?.clientId !== clientFilter) return false;
      if (itemFilter && row.itemId !== itemFilter) return false;
      if (typeFilter && row.type !== typeFilter) return false;
      if (fromDate && new Date(row.createdAt) < new Date(dateStart(fromDate))) return false;
      if (toDate && new Date(row.createdAt) >= new Date(dateAfterEnd(toDate))) return false;
      return true;
    });
    matching.sort(compareMovementEntryTime);
    const grouped = new Map<string, ExportRow[]>();
    for (const row of matching) {
      const item = itemById.get(row.itemId);
      const clientName = clientById.get(item?.clientId ?? "")?.name ?? "Client";
      const groupRows = grouped.get(clientName) ?? [];
      groupRows.push({
        date: new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(movementEntryTime(row))),
        item: `${item?.name ?? "Item"}${item?.unit ? ` (${item.unit})` : ""}`,
        type: movementLabel(row.type),
        rider: row.riderId ? riderById.get(row.riderId)?.name ?? "Rider" : "",
        quantity: signedQty(row),
        reference: row.reference ?? "",
        destination: row.destination ?? "",
        note: row.type === "adjust" ? correctionDescription(row, sourceRows) : row.note ?? "",
      });
      grouped.set(clientName, groupRows);
    }
    return [...grouped.entries()].map(([name, groupRows]) => ({ name, rows: groupRows }));
  }

  async function loadFilteredHistoryForExport() {
    let allRows: MovementRow[] = [];
    if (data.online && data.workspaceId) {
      await requireActiveSession(data.supabase);
      let query = data.supabase.from("movement_entry_times")
          .select("id,workspace_id,item_id,user_id,type,qty,reference,destination,note,created_at,device_time,rider_id,run_id,source_movement_id,corrects_movement_id,cancels_dispatch,entry_time")
        .eq("workspace_id", data.workspaceId).order("entry_time", { ascending: false }).order("id");
        if (itemFilter) query = query.eq("item_id", itemFilter);
        if (typeFilter) query = query.eq("type", typeFilter);
        if (fromDate) query = query.gte("created_at", dateStart(fromDate));
        if (toDate) query = query.lt("created_at", dateAfterEnd(toDate));
        const result = await fetchAllPages(query);
        const batch: MovementRow[] = result.map((row) => ({
          id: row.id, workspaceId: row.workspace_id, itemId: row.item_id, userId: row.user_id,
          type: row.type as MovementType, qty: Number(row.qty), reference: row.reference, destination: row.destination,
          note: row.note, createdAt: row.created_at, deviceTime: row.entry_time ?? row.device_time, riderId: row.rider_id, runId: row.run_id, sourceMovementId: row.source_movement_id, correctsMovementId: row.corrects_movement_id, cancelsDispatch: row.cancels_dispatch, syncStatus: "synced", includedInBase: true,
        }));
        allRows.push(...batch);
        await inventoryDb.movements.bulkPut(batch as LocalMovement[]);
    } else {
      allRows = [...data.movements];
    }
    const knownIds = new Set(allRows.map((row) => row.id));
    allRows.push(...data.movements.filter((row) => row.syncStatus !== "synced" && !knownIds.has(row.id)));
    return toHistoryExportGroups(allRows);
  }

  function resetFilters() {
    setClientFilter(""); setItemFilter(""); setTypeFilter(""); setFromDate(""); setToDate(""); setPage(0);
    setDateFilterOpen(false); setMoreFiltersOpen(false); setRows([]); setHasMore(false);
    setHistoryError(""); setHistoryErrorDetail("");
    setFiltersClearedMessage("Filters cleared");
    window.setTimeout(() => setFiltersClearedMessage(""), 2200);
  }

  function openCorrection(row: MovementRow) {
    setCorrecting(row);
    setGoodsNeverLeft(false);
    setAdjustQty(String(-signedQty(row)));
    setReason("");
    setCorrectError("");
    setCorrectErrorDetail("");
    setCorrectErrorFieldId(undefined);
    setCorrectMessage("");
  }

  function openGoodsNeverLeft(row: MovementRow) {
    setCorrecting(row);
    setGoodsNeverLeft(true);
    setAdjustQty(String(Math.max(0, outStillWithRider(row))));
    setReason(""); setCorrectError(""); setCorrectErrorDetail(""); setCorrectErrorFieldId(undefined); setCorrectMessage("");
  }

  function correctionDescription(row: MovementRow, sourceRows: MovementRow[] = rows) {
    const targetId = row.correctsMovementId ?? correctionTargetId(row.note);
    const source = targetId ? sourceRows.find((candidate) => candidate.id === targetId) : undefined;
    const reasonText = visibleMovementNote(row.note)
      .replace(/^Correction of .*?\. Reason:\s*/, "")
      .replace(/^Correction for [^:]+:\s*/, "");
    if (!source) return visibleMovementNote(row.note).replace(/^Correction for [^:]+:/, "Correction of an earlier movement:");
    const item = itemById.get(source.itemId);
    const date = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(new Date(movementEntryTime(source)));
    const correctionText = `Correction of ${movementLabel(source.type)} ${formatQuantity(signedQty(source))} ${item?.unit ?? "pieces"} on ${date}. Reason: ${reasonText}`;
    return row.cancelsDispatch ? `Goods never left. ${correctionText}` : correctionText;
  }

  async function saveCorrection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!correcting || !data.workspaceId || !data.userId) {
      setCorrectError("Your account is still loading.");
      return;
    }
    const parsedQty = Number(adjustQty);
    if (!Number.isInteger(parsedQty) || (goodsNeverLeft ? parsedQty <= 0 : parsedQty === 0)) {
      setCorrectError("Enter a non-zero whole-number adjustment. Use a minus sign to remove stock.");
      setCorrectErrorFieldId("adjustment-quantity");
      return;
    }
    if (!reason.trim()) {
      setCorrectError("Enter a reason for this correction.");
      setCorrectErrorFieldId("correction-reason");
      return;
    }
    const deviceTime = new Date().toISOString();
    const correction: LocalMovement = {
      id: crypto.randomUUID(),
      workspaceId: data.workspaceId,
      itemId: correcting.itemId,
      userId: data.userId,
      type: "adjust",
      qty: parsedQty,
      riderId: correcting.type === "out" ? correcting.riderId : null,
      correctsMovementId: correcting.id,
      cancelsDispatch: goodsNeverLeft,
      reference: correcting.reference,
      destination: null,
      note: `${goodsNeverLeft ? "Goods never left" : `Correction of ${movementLabel(correcting.type)} ${formatQuantity(signedQty(correcting))} ${itemById.get(correcting.itemId)?.unit ?? "pieces"} on ${new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(new Date(movementEntryTime(correcting)))}`}. Reason: ${reason.trim()}\n[correction:${correcting.id}]`,
      createdAt: deviceTime,
      deviceTime,
      syncStatus: "pending",
      includedInBase: false,
    };

    setCorrectingBusy(true);
    setCorrectError("");
    setCorrectErrorDetail("");
    setCorrectErrorFieldId(undefined);
    try {
      await inventoryDb.movements.add(correction);
      setRows((current) => [correction, ...current]);
      setCorrecting(null);
      window.dispatchEvent(new Event("sj-inventory-updated"));
      if (navigator.onLine) {
        const result = await syncPendingMovements(data.supabase, { workspaceId: data.workspaceId, userId: data.userId }, () => {});
        const saved = await inventoryDb.movements.get(correction.id);
        if (saved?.syncStatus === "synced") {
          setCorrectMessage("Adjustment saved."); setCorrectMessageKind("success"); playActionFeedback();
        } else {
          setCorrectError("Saved on this phone. Couldn't upload, tap to try again.");
          setCorrectErrorDetail(saved?.syncError ?? result.errors[0] ?? "");
        }
        window.dispatchEvent(new Event("sj-inventory-updated"));
      } else {
        setCorrectMessage("Saved on this phone. It will upload when you're back online.");
        setCorrectMessageKind("offline"); playActionFeedback();
      }
    } catch (error) {
      if (data.invalidateSession(error)) {
        setRows([]); setCorrectError("Please sign in again."); setCorrectErrorDetail(formatErrorDetails(error));
      } else {
        setCorrectError("Couldn't save this adjustment. Check the quantity and reason, then try again.");
        setCorrectErrorDetail(formatErrorDetails(error));
      }
    } finally {
      setCorrectingBusy(false);
    }
  }

  return <>
    <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between"><div><p className="text-sm font-medium text-primary">Movement log</p><h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-[30px]">History</h1><p className="mt-1.5 text-sm text-muted">All movements, newest first. Corrections are added as new entries.</p></div><ExportButtons title="Movement history" subtitle={`Filtered movements${fromDate || toDate ? ` · ${fromDate || "earliest"} to ${toDate || "latest"}` : " · All dates"}`} filename={`history-${fromDate || "all"}-${toDate || "dates"}`} columns={historyExportColumns} groups={toHistoryExportGroups(visibleRows)} loadGroups={loadFilteredHistoryForExport} /></div>
    {showingStaleData ? <StaleDataNotice onRetry={retryHistory} /> : (data.error || historyError) && <div className="mt-5"><ActionFeedback kind="error" message={historyError || data.error} details={historyError ? historyErrorDetail || undefined : data.errorDetail || undefined} onDismiss={historyError ? () => { setHistoryError(""); setHistoryErrorDetail(""); } : data.dismissError} actionLabel="Try again" onAction={data.error ? () => void data.refreshOnline().catch(() => {}) : () => setHistoryRequestKey((key) => key + 1)} /></div>}
    {correctMessage && <div className="mt-5"><ActionFeedback kind={correctMessageKind} message={correctMessage} onDismiss={() => setCorrectMessage("")} /></div>}
    {correctError && !correcting && <div className="mt-5"><ActionFeedback kind="error" message={correctError} details={correctErrorDetail || undefined} onDismiss={() => { setCorrectError(""); setCorrectErrorDetail(""); }} /></div>}
    {queueCount > 0 && <p className="mt-4 flex items-center gap-2 text-xs text-muted"><LoaderCircle size={14} className="animate-spin" />{queueCount} saved movement{queueCount === 1 ? "" : "s"} waiting to upload</p>}

    <section className="mt-6 rounded-2xl border border-border bg-white p-4 shadow-[0_2px_10px_rgba(30,64,175,0.04)] sm:p-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[auto_minmax(180px,1fr)_auto_auto] lg:items-center" aria-label="Filter history">
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:col-span-2 sm:mx-0 sm:px-0 lg:col-span-1">
        <button type="button" aria-pressed={!typeFilter && !clientFilter && !itemFilter && !fromDate && !toDate} onClick={resetFilters} className={`min-h-10 shrink-0 rounded-full px-4 text-sm font-semibold transition ${!typeFilter && !clientFilter && !itemFilter && !fromDate && !toDate ? "bg-primary text-white" : "bg-surface text-slate-700 hover:bg-blue-100"}`}>All</button>
        <button type="button" aria-pressed={typeFilter === "in"} onClick={() => { setTypeFilter(typeFilter === "in" ? "" : "in"); setPage(0); }} className={`min-h-10 shrink-0 rounded-full px-4 text-sm font-medium transition ${typeFilter === "in" ? "bg-primary text-white" : "bg-surface text-slate-700 hover:bg-blue-100"}`}>Received</button>
        <button type="button" aria-pressed={typeFilter === "out"} onClick={() => { setTypeFilter(typeFilter === "out" ? "" : "out"); setPage(0); }} className={`min-h-10 shrink-0 rounded-full px-4 text-sm font-medium transition ${typeFilter === "out" ? "bg-primary text-white" : "bg-surface text-slate-700 hover:bg-blue-100"}`}>Out</button><button type="button" aria-pressed={typeFilter === "return"} onClick={() => { setTypeFilter(typeFilter === "return" ? "" : "return"); setPage(0); }} className={`min-h-10 shrink-0 rounded-full px-4 text-sm font-medium transition ${typeFilter === "return" ? "bg-primary text-white" : "bg-surface text-slate-700 hover:bg-blue-100"}`}>Returned</button>
        </div>
        <div className="relative"><select aria-label="Filter by client" value={clientFilter} onChange={(event) => { setClientFilter(event.target.value); setItemFilter(""); setPage(0); }} className="h-11 w-full appearance-none rounded-xl border border-border bg-white px-3 pr-9 text-sm outline-none focus:border-primary"><option value="">All clients</option>{data.clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}</select><ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted" /></div>
        <button type="button" aria-pressed={dateFilterOpen || Boolean(fromDate || toDate)} onClick={() => setDateFilterOpen((open) => !open)} className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-medium transition ${dateFilterOpen || fromDate || toDate ? "bg-primary text-white" : "border border-border bg-white text-slate-700 hover:bg-surface"}`}><CalendarDays size={15} /> Date</button>
        <button type="button" aria-expanded={moreFiltersOpen} onClick={() => setMoreFiltersOpen((open) => !open)} className={`min-h-11 rounded-xl px-4 text-sm font-medium transition ${itemFilter || typeFilter === "adjust" ? "bg-blue-100 text-primary-dark" : "border border-border bg-white text-slate-700 hover:bg-surface"}`}>{moreFiltersOpen ? "Fewer filters" : "More filters"}</button>
      </div>
      {dateFilterOpen && <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div><label htmlFor="history-from" className="mb-1.5 block text-xs font-semibold text-muted">From</label><input id="history-from" aria-label="From date" type="date" autoComplete="off" value={fromDate} max={toDate || undefined} onChange={(event) => { setFromDate(event.target.value); setPage(0); }} className="h-11 w-full rounded-xl border border-border px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-blue-100" /></div>
        <div><label htmlFor="history-to" className="mb-1.5 block text-xs font-semibold text-muted">To</label><input id="history-to" aria-label="To date" type="date" autoComplete="off" value={toDate} min={fromDate || undefined} onChange={(event) => { setToDate(event.target.value); setPage(0); }} className="h-11 w-full rounded-xl border border-border px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-blue-100" /></div>
      </div>}
      {moreFiltersOpen && <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="relative"><select aria-label="Filter by product" value={itemFilter} onChange={(event) => { setItemFilter(event.target.value); setPage(0); }} className="h-11 w-full appearance-none rounded-xl border border-border bg-white px-3 pr-9 text-sm outline-none focus:border-primary"><option value="">All products</option>{clientItems.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted" /></div>
        <button type="button" aria-pressed={typeFilter === "adjust"} onClick={() => { setTypeFilter(typeFilter === "adjust" ? "" : "adjust"); setPage(0); }} className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3 text-sm font-medium sm:col-span-2 sm:w-fit ${typeFilter === "adjust" ? "border-primary bg-blue-50 text-primary-dark" : "border-border text-slate-700 hover:bg-surface"}`}><Check size={16} className={typeFilter === "adjust" ? "opacity-100" : "opacity-0"} aria-hidden="true" />Show adjustments</button>
      </div>}
      {(clientFilter || itemFilter || typeFilter || fromDate || toDate) && <button type="button" onClick={resetFilters} className="mt-3 inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-primary hover:bg-surface"><X size={14} /> Clear filters</button>}
      {filtersClearedMessage && <p className="mt-2 text-sm font-medium text-primary" role="status" aria-live="polite">{filtersClearedMessage}</p>}
    </section>

    <section className="mt-5 overflow-hidden rounded-2xl border border-border bg-white shadow-[0_2px_10px_rgba(30,64,175,0.04)]">
      {visibleRows.length ? <>
        <div className="hidden overflow-x-auto lg:block">
          <table className="w-full min-w-[1040px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-muted"><tr><th scope="col" className="px-5 py-4 font-semibold">Item</th><th scope="col" className="px-5 py-4 font-semibold">Client</th><th scope="col" className="px-5 py-4 font-semibold">Movement</th><th scope="col" className="px-5 py-4 font-semibold">Rider</th><th scope="col" className="px-5 py-4 font-semibold">Reference / destination</th><th scope="col" className="px-5 py-4 font-semibold">Entry time</th><th scope="col" className="px-5 py-4"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody className="divide-y divide-border">{visibleRows.map((row) => {
              const item = itemById.get(row.itemId);
              const client = item ? clientById.get(item.clientId) : undefined;
              const impact = signedQty(row);
              const typeTone = row.type === "in" ? "bg-blue-50 text-primary" : row.type === "out" ? "bg-slate-100 text-slate-700" : "bg-indigo-50 text-indigo-700";
              return <tr key={row.id} className="hover:bg-slate-50">
                <td className="px-5 py-4"><p className="font-semibold text-foreground">{item?.name ?? "Item"}</p><p className="mt-1 text-xs text-muted">{item?.unit ?? ""}</p>{wasCorrected(row) && <span className="mt-1 inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">Corrected</span>}</td>
                <td className="px-5 py-4 text-sm text-muted">{client?.name ?? "Client"}</td>
                <td className="px-5 py-4"><span className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${typeTone}`}>{movementLabel(row.type)} {impact > 0 ? "+" : ""}{formatQuantity(impact)} {item?.unit ?? ""}</span>{row.syncStatus && row.syncStatus !== "synced" && <p className={`mt-1 text-xs ${row.syncStatus === "failed" ? "text-error" : "text-blue-800"}`}>{row.syncStatus === "failed" ? "Couldn't upload" : "Waiting to upload"}</p>}</td>
                <td className="px-5 py-4 text-sm text-muted">{row.riderId ? riderById.get(row.riderId)?.name ?? "Rider" : "—"}</td>
                <td className="max-w-64 px-5 py-4"><p className="truncate text-sm text-foreground">{row.type === "adjust" ? "—" : row.reference || "No reference"}</p>{row.destination && <p className="mt-1 truncate text-xs text-muted">To {row.destination}</p>}{row.type === "adjust" && row.note && <p className="mt-1 whitespace-pre-wrap break-words text-xs text-muted">{correctionDescription(row)}</p>}</td>
                <td className="whitespace-nowrap px-5 py-4 text-sm text-muted">{new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(movementEntryTime(row)))}</td>
                <td className="px-5 py-4 text-right"><button type="button" onClick={() => openCorrection(row)} className="min-h-9 rounded-lg border border-border px-3 text-xs font-semibold text-primary transition hover:bg-surface">Correct</button>{row.type === "out" && row.riderId && row.runId && outStillWithRider(row) > 0 && <button type="button" onClick={() => openGoodsNeverLeft(row)} className="mt-1 min-h-9 rounded-lg border border-border px-3 text-xs font-semibold text-primary transition hover:bg-surface">Goods never left</button>}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <ul className="divide-y divide-border lg:hidden">{visibleRows.map((row) => {
          const item = itemById.get(row.itemId);
          const client = item ? clientById.get(item.clientId) : undefined;
          const impact = signedQty(row);
          const typeTone = row.type === "in" ? "bg-blue-50 text-primary" : row.type === "out" ? "bg-slate-100 text-slate-700" : "bg-indigo-50 text-indigo-700";
          return <li key={row.id} className="px-4 py-4">
            <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="truncate text-sm font-semibold text-foreground">{item?.name ?? "Item"}</p>{wasCorrected(row) && <span className="mt-1 inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">Corrected</span>}<p className="mt-1 truncate text-xs text-muted">{client?.name ?? "Client"}{row.type !== "adjust" && row.reference ? ` / ${row.reference}` : ""}{row.riderId ? ` · ${riderById.get(row.riderId)?.name ?? "Rider"}` : ""}</p></div><span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${typeTone}`}>{movementLabel(row.type)}</span></div>
            <div className="mt-3 flex items-center justify-between gap-3"><div><p className={`text-sm font-semibold ${impact >= 0 ? "text-primary" : "text-slate-700"}`}>{impact > 0 ? "+" : ""}{formatQuantity(impact)} <span className="text-xs font-medium text-muted">{item?.unit ?? ""}</span></p><p className="mt-1 text-[11px] text-muted">{new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(movementEntryTime(row)))}{row.destination ? ` / To ${row.destination}` : ""}</p></div><button type="button" onClick={() => openCorrection(row)} className="min-h-9 shrink-0 rounded-lg border border-border px-3 text-xs font-semibold text-primary transition hover:bg-surface">Correct</button>{row.type === "out" && row.riderId && row.runId && outStillWithRider(row) > 0 && <button type="button" onClick={() => openGoodsNeverLeft(row)} className="min-h-9 shrink-0 rounded-lg border border-border px-3 text-xs font-semibold text-primary">Goods never left</button>}</div>
            {row.syncStatus && row.syncStatus !== "synced" && <p className={`mt-2 text-xs ${row.syncStatus === "failed" ? "text-error" : "text-blue-800"}`}>{row.syncStatus === "failed" ? "Couldn't upload" : "Waiting to upload"}</p>}
            {row.type === "adjust" && row.note && <p className="mt-2 whitespace-pre-wrap break-words text-xs text-muted">{correctionDescription(row)}</p>}
          </li>;
        })}</ul>
      </> : <div className="px-6 py-14 text-center"><Search size={26} className="mx-auto text-primary" /><p className="mt-3 text-sm font-semibold text-foreground">{!data.items.length ? "Set up your inventory first" : page === 0 && !clientFilter && !itemFilter && !typeFilter && !fromDate && !toDate ? "No movements recorded yet" : "No movements found"}</p><p className="mt-1 text-sm text-muted">{!data.items.length ? "Add a client business and products, then record their stock movements." : page === 0 && !clientFilter && !itemFilter && !typeFilter && !fromDate && !toDate ? "Record a movement to start building your history." : "Try changing or clearing your filters."}</p>{!data.items.length && <Link href="/record" className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark">Set up inventory</Link>}{data.items.length > 0 && page === 0 && !clientFilter && !itemFilter && !typeFilter && !fromDate && !toDate && <Link href="/record" className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark">Record first movement</Link>}</div>}
      {fetching && <div className="flex items-center justify-center gap-2 border-t border-border px-5 py-4 text-xs text-muted"><LoaderCircle size={15} className="animate-spin" /> Loading your movement history…</div>}
      {!fetching && hasMore && <div className="border-t border-border p-4 text-center"><button type="button" onClick={() => setPage((current) => current + 1)} className="min-h-10 rounded-xl border border-border px-4 text-sm font-semibold text-primary hover:bg-surface">Load older movements</button></div>}
    </section>

    {correcting && <div className="fixed inset-0 z-50 flex h-[100dvh] items-end justify-center overflow-y-auto overscroll-contain bg-slate-950/40 p-0 sm:items-center sm:p-4" role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !correctingBusy) setCorrecting(null); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="correction-title" className="my-auto max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-full min-w-0 max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-2xl sm:p-6">
        <div className="flex items-start justify-between gap-4"><div><p className="text-sm font-medium text-primary">History correction</p><h2 id="correction-title" className="mt-1 text-xl font-semibold tracking-tight text-foreground">{goodsNeverLeft ? "Goods never left" : "Add an adjustment"}</h2><p className="mt-1 text-sm text-muted">{goodsNeverLeft ? "Restore the remaining goods to stock and clear them from this rider. A reason is required." : "The original entry stays in history. This adds a new stock adjustment."}</p></div><button type="button" aria-label="Close correction" onClick={() => setCorrecting(null)} className="flex size-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface"><X size={18} /></button></div>
        <form onSubmit={saveCorrection} className="mt-5 space-y-4">
          <div className="rounded-xl border border-border bg-surface px-4 py-3"><p className="text-sm font-semibold text-foreground">{itemById.get(correcting.itemId)?.name ?? "Item"}</p><p className="mt-1 text-xs text-muted">{clientById.get(itemById.get(correcting.itemId)?.clientId ?? "")?.name ?? "Client"} · Original movement: {correcting.type} {formatQuantity(correcting.qty)}</p></div>
          <div><label htmlFor="adjustment-quantity" className="mb-2 block text-sm font-semibold text-foreground">{goodsNeverLeft ? "Quantity to restore" : "Adjustment quantity"}</label><div className="flex gap-2">{!goodsNeverLeft && <button type="button" aria-label="Toggle adjustment sign" onClick={() => setAdjustQty((current) => current.startsWith("-") ? current.slice(1) : `-${current}`)} className="min-h-12 min-w-12 rounded-xl border border-border text-base font-semibold">±</button>}<input id="adjustment-quantity" type="text" inputMode="numeric" autoComplete="off" value={adjustQty} onChange={(event) => { const next = event.target.value; if (goodsNeverLeft ? /^\d*$/.test(next) : next === "" || next === "-" || /^-?\d+$/.test(next)) setAdjustQty(next); }} placeholder={goodsNeverLeft ? "Remaining quantity" : "Use a minus sign to remove stock"} aria-invalid={Boolean(correctErrorFieldId === "adjustment-quantity")} className={`h-12 w-full min-w-0 rounded-xl border px-4 text-base outline-none focus:border-primary focus:ring-4 focus:ring-blue-100 ${correctErrorFieldId === "adjustment-quantity" ? "border-error ring-red-100" : "border-border"}`} required /></div>{correctErrorFieldId === "adjustment-quantity" && <p className="mt-1.5 text-sm text-error" role="alert">{correctError}</p>}<p className="mt-1.5 text-xs text-muted">{goodsNeverLeft ? "This restores the goods and removes them from the rider’s outstanding quantity." : "Use whole numbers only. Positive adds stock; negative removes stock. The original movement’s reversal is prefilled."}</p></div>
          <div><label htmlFor="correction-reason" className="mb-2 block text-sm font-semibold text-foreground">Reason <span className="text-error">*</span></label><textarea id="correction-reason" autoComplete="off" value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={500} placeholder="Explain why this adjustment is needed" aria-invalid={Boolean(correctErrorFieldId === "correction-reason")} className={`w-full min-w-0 resize-y rounded-xl border px-4 py-3 text-base outline-none focus:border-primary focus:ring-4 focus:ring-blue-100 ${correctErrorFieldId === "correction-reason" ? "border-error ring-red-100" : "border-border"}`} required />{correctErrorFieldId === "correction-reason" && <p className="mt-1.5 text-sm text-error" role="alert">{correctError}</p>}</div>
          {correctError && !correctErrorFieldId && <ActionFeedback kind="error" message={correctError} details={correctErrorDetail || undefined} onDismiss={() => { setCorrectError(""); setCorrectErrorDetail(""); }} />}
          <div className="flex gap-3 pt-1"><button type="button" disabled={correctingBusy} onClick={() => setCorrecting(null)} className="min-h-12 flex-1 rounded-xl border border-border px-4 text-sm font-semibold text-slate-700 hover:bg-surface">Cancel</button><button type="submit" disabled={correctingBusy || !reason.trim() || !adjustQty} className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark disabled:cursor-not-allowed disabled:bg-slate-300">{correctingBusy && <LoaderCircle size={17} className="animate-spin" />} {goodsNeverLeft ? "Save cancellation" : "Save adjustment"}</button></div>
        </form>
      </section>
    </div>}
  </>;
}
