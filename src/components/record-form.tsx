"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AlertCircle, Check, CheckCircle2, ChevronDown, Cloud, CloudOff, LoaderCircle, Minus, Plus, Search, Wifi, WifiOff } from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { inventoryDb, type CachedClient, type CachedItem, type LocalMovement } from "@/lib/inventory-db";
import { syncPendingMovements, type SyncIdentity } from "@/lib/movement-sync";
import { UNIT_LABEL_MAX_LENGTH, validateUnitLabel } from "@/lib/unit-validation";

function formatQty(value: number) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: Number.isInteger(value) ? 0 : 3 }).format(value);
}

function localDateInputValue(date = new Date()) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export function RecordForm({ fixedType = "in" }: { fixedType?: "in" }) {
  const supabase = useMemo(() => createClient(), []);
  const [clients, setClients] = useState<CachedClient[]>([]);
  const [items, setItems] = useState<CachedItem[]>([]);
  const [movements, setMovements] = useState<LocalMovement[]>([]);
  const [identity, setIdentity] = useState<SyncIdentity | null>(null);
  const identityRef = useRef<SyncIdentity | null>(null);
  const [selectedClientId, setSelectedClientId] = useState("");
  const [selectedItemId, setSelectedItemId] = useState("");
  const [itemSearch, setItemSearch] = useState("");
  const type = fixedType;
  const [quantity, setQuantity] = useState("");
  const [movementDate, setMovementDate] = useState(localDateInputValue);
  const [reference, setReference] = useState("");
  const [pendingCount, setPendingCount] = useState(0);
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncFailed, setSyncFailed] = useState(false);
  const [catalogError, setCatalogError] = useState("");
  const [catalogMessage, setCatalogMessage] = useState("");
  const [saveError, setSaveError] = useState("");
  const [clientActionError, setClientActionError] = useState("");
  const [itemActionError, setItemActionError] = useState("");
  const [savedMessage, setSavedMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [addItemOpen, setAddItemOpen] = useState(false);
  const [addClientOpen, setAddClientOpen] = useState(false);
  const [newClientName, setNewClientName] = useState("");
  const [newClientContact, setNewClientContact] = useState("");
  const [addingClient, setAddingClient] = useState(false);
  const [newItemName, setNewItemName] = useState("");
  const [newItemUnit, setNewItemUnit] = useState("units");
  const [newItemUnitError, setNewItemUnitError] = useState("");
  const [newItemReorderLevel, setNewItemReorderLevel] = useState("5");
  const [newItemSku, setNewItemSku] = useState("");
  const [addingItem, setAddingItem] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const syncingRef = useRef(false);

  const refreshQueue = useCallback(async (workspaceId?: string) => {
    const all = await inventoryDb.movements.toArray();
    const scoped = workspaceId ? all.filter((movement) => movement.workspaceId === workspaceId) : all;
    setMovements(scoped.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    setPendingCount(scoped.filter((movement) => movement.syncStatus !== "synced").length);
    setSyncFailed(scoped.some((movement) => movement.syncStatus === "failed"));
  }, []);

  const refreshCatalog = useCallback(async (user: User) => {
    if (!navigator.onLine) return null;
    const { data: member, error: memberError } = await supabase
      .from("members")
      .select("workspace_id")
      .eq("user_id", user.id)
      .limit(1)
      .maybeSingle();
    if (memberError) throw memberError;
    if (!member) throw new Error("Your account is not linked to a workspace yet.");

    const workspaceId = member.workspace_id as string;
    const [clientResult, itemResult, levelResult] = await Promise.all([
      supabase.from("clients").select("id,workspace_id,name").eq("workspace_id", workspaceId).order("name"),
      supabase.from("items").select("id,workspace_id,client_id,name,sku,unit,reorder_level").eq("workspace_id", workspaceId).order("name"),
      supabase.from("stock_levels").select("item_id,on_hand").eq("workspace_id", workspaceId),
    ]);
    if (clientResult.error) throw clientResult.error;
    if (itemResult.error) throw itemResult.error;
    if (levelResult.error) throw levelResult.error;

    const levelMap = new Map(levelResult.data.map((level) => [level.item_id, Number(level.on_hand)]));
    const cachedClients: CachedClient[] = clientResult.data.map((client) => ({
      id: client.id, workspaceId: client.workspace_id, name: client.name,
    }));
    const cachedItems: CachedItem[] = itemResult.data.map((item) => ({
      id: item.id,
      workspaceId: item.workspace_id,
      clientId: item.client_id,
      name: item.name,
      sku: item.sku,
      unit: item.unit,
      reorderLevel: Number(item.reorder_level),
      onHand: levelMap.get(item.id) ?? 0,
    }));

    await inventoryDb.transaction("rw", inventoryDb.clients, inventoryDb.items, inventoryDb.movements, inventoryDb.settings, async () => {
      await inventoryDb.clients.where("workspaceId").equals(workspaceId).delete();
      await inventoryDb.items.where("workspaceId").equals(workspaceId).delete();
      await inventoryDb.clients.bulkPut(cachedClients);
      await inventoryDb.items.bulkPut(cachedItems);
      await inventoryDb.settings.bulkPut([
        { key: "workspaceId", value: workspaceId },
        { key: "userId", value: user.id },
      ]);
      const previouslySynced = await inventoryDb.movements
        .where("workspaceId").equals(workspaceId)
        .filter((movement) => movement.syncStatus === "synced")
        .toArray();
      for (const movement of previouslySynced) {
        await inventoryDb.movements.update(movement.id, { includedInBase: true });
      }
    });

    const nextIdentity = { workspaceId, userId: user.id };
    identityRef.current = nextIdentity;
    setIdentity(nextIdentity);
    setClients(cachedClients);
    setItems(cachedItems);
    setCatalogError("");
    await refreshQueue(workspaceId);
    return nextIdentity;
  }, [refreshQueue, supabase]);

  const syncQueue = useCallback(async (context: SyncIdentity) => {
    if (!navigator.onLine || syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      await syncPendingMovements(supabase, context, (message) => setSyncFailed(Boolean(message)));
      const cachedItems = await inventoryDb.items.where("workspaceId").equals(context.workspaceId).toArray();
      setItems(cachedItems);
      await refreshQueue(context.workspaceId);
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [refreshQueue, supabase]);

  useEffect(() => {
    let active = true;
    const hydrate = async () => {
      try {
        setOnline(navigator.onLine);
        const interrupted = await inventoryDb.movements.where("syncStatus").equals("syncing").toArray();
        for (const movement of interrupted) {
          await inventoryDb.movements.update(movement.id, { syncStatus: "pending" });
        }
        const storedWorkspace = await inventoryDb.settings.get("workspaceId");
        const storedUser = await inventoryDb.settings.get("userId");
        if (storedWorkspace && storedUser) {
          const cachedClients = await inventoryDb.clients.where("workspaceId").equals(storedWorkspace.value).toArray();
          const cachedItems = await inventoryDb.items.where("workspaceId").equals(storedWorkspace.value).toArray();
          if (active) {
            setClients(cachedClients);
            setItems(cachedItems);
            const cachedIdentity = { workspaceId: storedWorkspace.value, userId: storedUser.value };
            identityRef.current = cachedIdentity;
            setIdentity(cachedIdentity);
            await refreshQueue(cachedIdentity.workspaceId);
          }
        }
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user && navigator.onLine) {
          const context = await refreshCatalog(session.user);
          if (context) await syncQueue(context);
        } else if (!storedWorkspace) {
          setCatalogError("Connect once to load this workspace’s clients and items for offline entry.");
        }
      } catch {
        if (active) setCatalogError(navigator.onLine ? "Could not load your workspace data." : "No saved workspace data on this device yet.");
      }
    };

    const handleOnline = async () => {
      setOnline(true);
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.user) return;
        const context = await refreshCatalog(session.user);
        if (context) await syncQueue(context);
      } catch {
        setCatalogError("Could not refresh workspace data. Your saved movement is still on this device.");
      }
    };
    const handleOffline = () => setOnline(false);
    const retryTimer = window.setInterval(() => {
      const context = identityRef.current;
      if (navigator.onLine && context) void syncQueue(context);
    }, 30_000);

    void hydrate();
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      active = false;
      window.clearInterval(retryTimer);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [refreshCatalog, refreshQueue, supabase, syncQueue]);

  const selectedClient = clients.find((client) => client.id === selectedClientId);
  const clientItems = items.filter((item) => item.clientId === selectedClientId);
  const matchingItems = clientItems.filter((item) => {
    const query = itemSearch.trim().toLowerCase();
    return !query || item.name.toLowerCase().includes(query) || (item.sku ?? "").toLowerCase().includes(query);
  });
  const selectedItem = items.find((item) => item.id === selectedItemId);
  const localOverlay = movements
    .filter((movement) => movement.itemId === selectedItemId && !movement.includedInBase)
    .reduce((total, movement) => total + (movement.type === "in" ? movement.qty : -movement.qty), 0);
  const onHand = selectedItem ? selectedItem.onHand + localOverlay : 0;
  const numericQty = Number(quantity);
  const formattedMovementDate = movementDate
    ? new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${movementDate}T12:00:00`))
    : "Choose a date";
  const exceedsStock = false;
  const invalidQuantity = quantity.trim() !== "" && (!Number.isInteger(numericQty) || numericQty <= 0);
  const canSave = Boolean(identity && selectedClient && selectedItem && movementDate && quantity.trim() && Number.isInteger(numericQty) && numericQty > 0 && !saving);

  function chooseClient(clientId: string) {
    setSelectedClientId(clientId);
    setSelectedItemId("");
    setItemSearch("");
    setSaveError("");
    setSavedMessage("");
    setCatalogMessage("");
  }

  function adjustQuantity(amount: number) {
    const next = Math.max(0, (Number(quantity) || 0) + amount);
    setQuantity(next === 0 ? "" : String(next));
    setSaveError("");
    setSavedMessage("");
  }

  async function addNewClient() {
    if (!newClientName.trim()) {
      setClientActionError("Enter a business name to continue.");
      return;
    }
    if (!identity) {
      setClientActionError("Your workspace is still loading. Wait a moment, then try again.");
      return;
    }
    if (!navigator.onLine) {
      setClientActionError("Connect to the internet to save a client business.");
      return;
    }
    setAddingClient(true);
    setClientActionError("");
    setSaveError("");
    try {
      const { data, error } = await supabase.from("clients").insert({
        workspace_id: identity.workspaceId,
        name: newClientName.trim(),
        contact: newClientContact.trim() || null,
      }).select("id,workspace_id,name").single();
      if (error) throw error;
      const newClient: CachedClient = {
        id: data.id,
        workspaceId: data.workspace_id,
        name: data.name,
      };
      await inventoryDb.clients.put(newClient);
      setClients((current) => [...current, newClient].sort((a, b) => a.name.localeCompare(b.name)));
      chooseClient(newClient.id);
      setNewClientName("");
      setNewClientContact("");
      setAddClientOpen(false);
      setClientActionError("");
      setCatalogMessage(`Client added. Now add products for ${newClient.name}.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not save the client business. Try again.";
      setClientActionError(message);
      setSaveError(message);
    } finally {
      setAddingClient(false);
    }
  }

  async function saveMovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave || !identity || !selectedItem) return;
    setSaving(true);
    setSaveError("");
    setSavedMessage("");
    const deviceTime = new Date().toISOString();
    const balanceAfterMovement = onHand + numericQty;
    const movementVerb = "Received";
    const lowStockMessage = balanceAfterMovement <= selectedItem.reorderLevel
      ? ` Low-stock alert reached at ${formatQty(selectedItem.reorderLevel)} ${selectedItem.unit}.`
      : "";
    // Store the selected business date at local noon so its calendar day stays
    // stable in the UTC-based daily closing view.
    const movementTime = new Date(`${movementDate}T12:00:00`).toISOString();
    const movement: LocalMovement = {
      id: crypto.randomUUID(),
      workspaceId: identity.workspaceId,
      itemId: selectedItem.id,
      userId: identity.userId,
      type,
      qty: numericQty,
      riderId: null,
      runId: null,
      amountNaira: null,
      reference: reference.trim() || null,
      destination: null,
      note: null,
      createdAt: movementTime,
      deviceTime,
      syncStatus: "pending",
      includedInBase: false,
    };

    try {
      await inventoryDb.movements.add(movement);
      setMovements((current) => [movement, ...current]);
      setPendingCount((count) => count + 1);
      setSavedMessage(`${movementVerb} ${formatQty(numericQty)} ${selectedItem.unit}. ${formatQty(balanceAfterMovement)} ${selectedItem.unit} on hand.${lowStockMessage} ${navigator.onLine ? "Syncing to the workspace." : "It will sync when you reconnect."}`);
      setQuantity("");
      setReference("");
      if (navigator.onLine) void syncQueue(identity);
    } catch {
      setSaveError("Could not save on this device. Check available storage and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function addNewItem() {
    if (!selectedClient) {
      setItemActionError("Save or choose a client business before adding a product.");
      return;
    }
    if (!identity) {
      setItemActionError("Your workspace is still loading. Wait a moment, then try again.");
      return;
    }
    if (!newItemName.trim()) {
      setItemActionError("Enter a product name to continue.");
      return;
    }
    const unitError = validateUnitLabel(newItemUnit);
    if (unitError) {
      setNewItemUnitError(unitError);
      return;
    }
    const reorderLevel = Number(newItemReorderLevel);
    if (!Number.isInteger(reorderLevel) || reorderLevel < 0) {
      setItemActionError("Enter a whole-number low-stock alert of zero or more.");
      return;
    }
    if (!navigator.onLine) {
      setItemActionError("Connect to the internet to save a new product.");
      return;
    }
    setAddingItem(true);
    setItemActionError("");
    setSaveError("");
    try {
      const { data, error } = await supabase.from("items").insert({
        workspace_id: identity.workspaceId,
        client_id: selectedClient.id,
        name: newItemName.trim(),
        sku: newItemSku.trim() || null,
        unit: newItemUnit.trim() || "units",
        reorder_level: reorderLevel,
      }).select("id,workspace_id,client_id,name,sku,unit,reorder_level").single();
      if (error) throw error;
      const newItem: CachedItem = {
        id: data.id,
        workspaceId: data.workspace_id,
        clientId: data.client_id,
        name: data.name,
        sku: data.sku,
        unit: data.unit,
        reorderLevel: Number(data.reorder_level),
        onHand: 0,
      };
      await inventoryDb.items.put(newItem);
      setItems((current) => [...current, newItem].sort((a, b) => a.name.localeCompare(b.name)));
      setSelectedItemId(newItem.id);
      setItemSearch(newItem.name);
      setNewItemName("");
      setNewItemSku("");
      setNewItemUnit("units");
      setNewItemUnitError("");
      setNewItemReorderLevel("5");
      setAddItemOpen(false);
      setItemActionError("");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not save the product. Try again.";
      setItemActionError(message);
      setSaveError(message);
    } finally {
      setAddingItem(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[30px]">{type === "in" ? "Receive goods" : "Dispatch goods"}</h1>
          <p className="mt-1.5 text-sm text-muted">{type === "in" ? "Record goods received into stock." : "Record goods sent out to a rider."}</p>
          <p className="mt-1 text-sm text-muted">{formattedMovementDate}</p>
        </div>
        <div className={`inline-flex w-fit items-center gap-2 rounded-full border px-3 py-2 text-xs font-medium ${syncFailed ? "border-red-200 bg-red-50 text-error" : "border-border bg-white text-muted"}`}>
          {syncFailed ? <CloudOff size={15} /> : <Cloud size={15} />}
          {pendingCount > 0 ? <><span>{pendingCount} pending sync</span>{syncFailed && <span>· Sync issue</span>}</> : syncFailed ? "Sync failed" : online ? "All changes synced" : "Offline"}
        </div>
      </div>

      {!online && <div className="mt-5 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"><WifiOff size={17} className="mt-0.5 shrink-0" /><p>Offline mode. Movements save on this device and sync when you reconnect.</p></div>}
      {syncFailed && <div role="status" className="mt-4 flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-error sm:flex-row sm:items-center sm:justify-between"><div className="flex items-start gap-2"><AlertCircle size={17} className="mt-0.5 shrink-0" /><p>A movement could not sync. Check the connection or available stock; the saved entry will retry.</p></div><button type="button" onClick={() => { if (identity) void syncQueue(identity); }} disabled={!online || syncing || !identity} className="ui-button-danger inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold">{syncing && <LoaderCircle size={15} className="animate-spin" />}{syncing ? "Retrying..." : "Retry sync"}</button></div>}
      {catalogError && clients.length === 0 && <div role="status" className="mt-5 rounded-xl border border-border bg-white px-4 py-3 text-sm text-muted">{catalogError}</div>}

      <form onSubmit={saveMovement} className="mt-6 rounded-2xl border border-border bg-white p-4 shadow-[0_2px_12px_rgba(30,64,175,0.05)] sm:p-7 lg:p-8">
        <div className="grid gap-5 md:grid-cols-2 md:gap-x-6 md:gap-y-6">
          <section>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="client" className="block text-sm font-semibold text-foreground">Client</label>
              <button type="button" onClick={() => { setAddClientOpen((open) => !open); setClientActionError(""); setSaveError(""); }} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-primary transition hover:bg-surface focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-100"><Plus size={16} /> Add client</button>
            </div>
            <div className="relative">
              <select id="client" value={selectedClientId} onChange={(event) => chooseClient(event.target.value)} required className="h-13 w-full appearance-none rounded-xl border border-border bg-white px-4 pr-11 text-base outline-none transition focus:border-primary focus:ring-4 focus:ring-blue-100">
                <option value="" disabled>Select a client business</option>
                {clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
              </select>
              <ChevronDown size={18} className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-muted" />
            </div>
            {clients.length === 0 && !catalogError && <p className="mt-2 text-sm text-muted">No client businesses yet. Add the business whose products you want to track.</p>}
            {catalogMessage && <p role="status" className="mt-2 text-sm text-primary-dark">{catalogMessage}</p>}
            {addClientOpen && <div className="mt-3 rounded-xl border border-border bg-slate-50 p-4">
              <div className="mb-3"><p className="text-sm font-semibold text-foreground">Add a client business</p><p className="mt-0.5 text-xs text-muted">You can add its products right after saving.</p></div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div><label htmlFor="new-client-name" className="mb-1.5 block text-xs font-semibold text-foreground">Business name</label><input id="new-client-name" autoFocus value={newClientName} onChange={(event) => { setNewClientName(event.target.value); setClientActionError(""); }} placeholder="e.g. Northstar Foods" className="h-11 w-full rounded-lg border border-border bg-white px-3 text-sm outline-none focus:border-primary focus:ring-4 focus:ring-blue-100" /></div>
                <div><label htmlFor="new-client-contact" className="mb-1.5 block text-xs font-semibold text-foreground">Contact (optional)</label><input id="new-client-contact" type="tel" inputMode="numeric" pattern="[0-9]{0,11}" maxLength={11} value={newClientContact} onChange={(event) => { setNewClientContact(event.target.value.replace(/\D/g, "").slice(0, 11)); setClientActionError(""); }} placeholder="Phone number (up to 11 digits)" className="h-11 w-full rounded-lg border border-border bg-white px-3 text-sm outline-none focus:border-primary focus:ring-4 focus:ring-blue-100" /></div>
              </div>
              {clientActionError && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-error">{clientActionError}</p>}
              <div className="mt-3 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" onClick={() => setAddClientOpen(false)} className="min-h-11 rounded-lg px-4 text-sm font-medium text-muted hover:bg-white">Cancel</button>
                <button type="button" onClick={() => void addNewClient()} disabled={addingClient} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark disabled:cursor-wait disabled:opacity-60">{addingClient && <LoaderCircle size={15} className="animate-spin" />}{addingClient ? "Saving client..." : "Save client"}</button>
              </div>
            </div>}
            </section>

          <section>
            <div className="mb-2 flex items-center justify-between gap-3">
              <label htmlFor="item-search" className="block text-sm font-semibold text-foreground">Item</label>
              <button type="button" onClick={() => { setAddItemOpen((open) => !open); setItemActionError(""); setSaveError(""); }} disabled={!selectedClientId} title={!selectedClientId ? "Save or choose a client business first" : undefined} className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-primary hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50"><Plus size={16} /> Add product</button>
            </div>
            <div className="relative">
              <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
              <input ref={searchRef} id="item-search" type="search" value={itemSearch} onChange={(event) => { setItemSearch(event.target.value); setSelectedItemId(""); setSaveError(""); }} disabled={!selectedClientId} placeholder={selectedClient ? "Search product name or SKU" : "Add or choose a client business first"} className="h-13 w-full rounded-xl border border-border bg-white pl-11 pr-4 text-base outline-none transition placeholder:text-slate-400 focus:border-primary focus:ring-4 focus:ring-blue-100 disabled:bg-slate-50" />
            </div>
            {selectedClientId && !selectedItem && <div className="mt-2 max-h-52 overflow-y-auto rounded-xl border border-border bg-white">
              {matchingItems.length ? matchingItems.map((item) => <button key={item.id} type="button" onClick={() => { setSelectedItemId(item.id); setItemSearch(item.name); setSaveError(""); }} className="flex min-h-12 w-full items-center justify-between gap-3 border-b border-border px-4 text-left last:border-b-0 hover:bg-surface"><span className="min-w-0"><span className="block truncate text-sm font-medium text-foreground">{item.name}</span><span className="block text-xs text-muted">{item.sku ? `${item.sku} · ${item.unit}` : item.unit}</span></span><span className="shrink-0 text-xs text-muted">{formatQty(item.onHand)} on hand</span></button>) : <div className="px-4 py-3"><p className="text-sm font-medium text-foreground">{clientItems.length === 0 ? `No products for ${selectedClient?.name} yet.` : "No products match your search."}</p><p className="mt-1 text-xs text-muted">{clientItems.length === 0 ? "Use “Add product” to create the first one." : "Try a different product name or SKU."}</p></div>}
            </div>}

            {addItemOpen && selectedClient && <div className="mt-3 rounded-xl border border-border bg-slate-50 p-4">
              <div className="mb-3"><p className="text-sm font-semibold text-foreground">Add product for {selectedClient.name}</p><p className="mt-0.5 text-xs text-muted">Products are tracked separately for each client business.</p></div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <input autoFocus value={newItemName} onChange={(event) => { setNewItemName(event.target.value); setItemActionError(""); }} placeholder="Item name" aria-label="New item name" className="h-11 rounded-lg border border-border px-3 text-sm outline-none focus:border-primary" />
                <input value={newItemSku} onChange={(event) => { setNewItemSku(event.target.value); setItemActionError(""); }} placeholder="SKU (optional)" aria-label="New item SKU" className="h-11 rounded-lg border border-border px-3 text-sm outline-none focus:border-primary" />
                <div>
                  <input value={newItemUnit} maxLength={UNIT_LABEL_MAX_LENGTH} onChange={(event) => { setNewItemUnit(event.target.value); setNewItemUnitError(""); setItemActionError(""); }} placeholder="e.g. pieces, bags, cartons" aria-label="Unit label" aria-invalid={Boolean(newItemUnitError)} aria-describedby="new-item-unit-hint new-item-unit-error" className="h-11 w-full rounded-lg border border-border px-3 text-sm outline-none focus:border-primary" />
                  <p id="new-item-unit-hint" className="mt-1 text-[11px] text-muted">The label for counting this product. Enter quantities elsewhere.</p>
                  {newItemUnitError && <p id="new-item-unit-error" role="alert" className="mt-1 text-xs text-error">{newItemUnitError}</p>}
                </div>
                <div><label htmlFor="new-item-reorder-level" className="mb-1 block text-xs font-semibold text-foreground">Low-stock alert at</label><input id="new-item-reorder-level" type="number" min="0" step="1" inputMode="numeric" value={newItemReorderLevel} onChange={(event) => { const next = event.target.value; if (next === "" || /^\d+$/.test(next)) setNewItemReorderLevel(next); setItemActionError(""); }} className="h-11 w-full rounded-lg border border-border px-3 text-sm outline-none focus:border-primary" /><p className="mt-1 text-[11px] text-muted">Alert when on hand reaches this amount.</p></div>
              </div>
              {itemActionError && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-error">{itemActionError}</p>}
              <div className="mt-3 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={() => setAddItemOpen(false)} className="min-h-11 rounded-lg px-4 text-sm text-muted hover:bg-white">Cancel</button><button type="button" onClick={() => void addNewItem()} disabled={addingItem} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark disabled:cursor-wait disabled:opacity-60">{addingItem && <LoaderCircle size={15} className="animate-spin" />}{addingItem ? "Saving product..." : "Save product"}</button></div>
            </div>}
          </section>

          {selectedItem && <section aria-live="polite" className="flex items-center justify-between gap-4 rounded-xl border border-border bg-blue-50 px-4 py-3.5 sm:px-5 md:col-span-2">
            <div><p className="text-xs font-medium text-muted">Current on-hand · {selectedClient?.name}</p><p className="mt-0.5 text-sm font-semibold text-foreground">{selectedItem.name}</p></div>
            <p className="shrink-0 text-lg font-semibold text-primary-dark">{formatQty(onHand)} <span className="text-xs font-medium text-muted">{selectedItem.unit}</span></p>
          </section>}

          <section className="md:col-span-2">
            <label htmlFor="quantity" className="mb-2 block text-sm font-semibold text-foreground">{type === "in" ? "Quantity received" : "Quantity going out"}</label>
            <div className="grid max-w-3xl grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-2 sm:grid-cols-[52px_minmax(0,1fr)_52px] sm:gap-3">
              <button type="button" aria-label="Decrease quantity by one" onClick={() => adjustQuantity(-1)} disabled={!quantity || Number(quantity) <= 0 || saving} className="flex h-12 items-center justify-center rounded-xl border border-border text-foreground transition hover:bg-surface disabled:cursor-not-allowed disabled:opacity-40 sm:h-[58px]"><Minus size={19} /></button>
              <div className="relative">
                <input id="quantity" type="number" min="1" step="1" inputMode="numeric" value={quantity} onChange={(event) => { const next = event.target.value; if (next === "" || /^\d+$/.test(next)) setQuantity(next); setSaveError(""); setSavedMessage(""); }} placeholder="0" className="h-12 w-full rounded-xl border border-primary bg-blue-50 px-4 pr-20 text-center text-2xl font-bold text-primary-dark outline-none transition focus:ring-4 focus:ring-blue-100 sm:h-[58px]" />
                {selectedItem && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted">{selectedItem.unit}</span>}
              </div>
              <button type="button" aria-label="Increase quantity by one" onClick={() => adjustQuantity(1)} disabled={saving} className="flex h-12 items-center justify-center rounded-xl border border-border text-foreground transition hover:bg-surface disabled:cursor-not-allowed disabled:opacity-40 sm:h-[58px]"><Plus size={19} /></button>
            </div>
            {exceedsStock && <p role="alert" className="mt-2 flex items-start gap-2 text-sm font-medium text-error"><AlertCircle size={17} className="mt-0.5 shrink-0" />Only {formatQty(onHand)} {selectedItem?.unit} on hand. Reduce the quantity to continue.</p>}
            {invalidQuantity && !exceedsStock && <p className="mt-2 text-sm text-error">Enter a whole number greater than zero.</p>}
          </section>

          <section className="grid gap-4 sm:grid-cols-2 md:col-span-2">
            <div>
              <label htmlFor="movement-date" className="mb-2 block text-sm font-semibold text-foreground">Movement date</label>
              <input id="movement-date" type="date" value={movementDate} onChange={(event) => setMovementDate(event.target.value)} className="h-12 w-full rounded-xl border border-border px-4 text-sm outline-none transition focus:border-primary focus:ring-4 focus:ring-blue-100" />
              <p className="mt-1.5 text-xs text-muted">Defaults to today. Choose an earlier date for late entries.</p>
            </div>
            <div>
              <label htmlFor="reference" className="mb-2 block text-sm font-semibold text-foreground">Waybill / Reference <span className="font-normal text-muted">· optional</span></label>
              <input id="reference" value={reference} onChange={(event) => setReference(event.target.value)} placeholder="Waybill or reference number" className="h-12 w-full rounded-xl border border-border px-4 text-sm outline-none transition focus:border-primary focus:ring-4 focus:ring-blue-100" />
            </div>
          </section>
        </div>

        {(saveError || savedMessage) && <div role={saveError ? "alert" : "status"} className={`mt-5 flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm ${saveError ? "border-red-200 bg-red-50 text-error" : "border-emerald-200 bg-emerald-50 text-emerald-900"}`}>{saveError ? <AlertCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" /> : <CheckCircle2 size={17} className="mt-0.5 shrink-0 text-emerald-600" aria-hidden="true" />}<p>{saveError || savedMessage}</p></div>}
        {catalogError && clients.length > 0 && <p className="mt-3 flex items-center gap-2 text-xs text-muted"><Wifi size={14} />Using saved workspace data. {catalogError}</p>}
        <button type="submit" disabled={!canSave} className="mt-6 flex min-h-[58px] w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 text-base font-semibold text-white shadow-sm transition hover:bg-primary-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:bg-slate-300 sm:ml-auto sm:w-auto sm:min-w-72">
          {saving ? <LoaderCircle size={19} className="animate-spin" /> : <Check size={19} />}
          {saving ? "Saving on this device…" : "Save receipt"}
        </button>
        <p className="mt-3 text-center text-xs text-muted">Saved locally first. {online ? "Syncs automatically." : "Will sync when you’re back online."}</p>
      </form>
      <p className="mt-4 flex items-center justify-center gap-1.5 text-center text-xs text-muted">{online ? <Cloud size={14} /> : <WifiOff size={14} />} After saving, the client stays selected for your next entry.</p>
    </div>
  );
}
