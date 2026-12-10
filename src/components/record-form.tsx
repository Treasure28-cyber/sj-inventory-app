"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AlertCircle, Check, ChevronDown, Cloud, LoaderCircle, Minus, Plus, Search, WifiOff } from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { inventoryDb, type CachedClient, type CachedItem, type LocalMovement } from "@/lib/inventory-db";
import { syncPendingMovements, type SyncIdentity } from "@/lib/movement-sync";
import { UNIT_LABEL_MAX_LENGTH, validateUnitLabel } from "@/lib/unit-validation";
import { SAVE_COPY, validateFirstProduct } from "@/lib/action-feedback-logic";
import { ActionFeedback, type FeedbackKind } from "@/components/action-feedback";
import { playActionFeedback } from "@/lib/action-feedback";
import { formatErrorDetails } from "@/lib/error-details";
import { fetchAllPages } from "@/lib/supabase-pagination";
import { InvalidSessionError, redirectToSignIn, requireActiveSession } from "@/lib/auth-session";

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
  const [online, setOnline] = useState(true);
  const [syncFailed, setSyncFailed] = useState(false);
  const [syncErrorDetail, setSyncErrorDetail] = useState("");
  const [catalogError, setCatalogError] = useState("");
  const [catalogMessage, setCatalogMessage] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saveErrorDetail, setSaveErrorDetail] = useState("");
  const [clientActionError, setClientActionError] = useState("");
  const [clientActionDetail, setClientActionDetail] = useState("");
  const [clientActionFieldId, setClientActionFieldId] = useState<string | undefined>();
  const [itemActionError, setItemActionError] = useState("");
  const [itemActionDetail, setItemActionDetail] = useState("");
  const [savedMessage, setSavedMessage] = useState("");
  const [savedMessageKind, setSavedMessageKind] = useState<FeedbackKind>("success");
  const [saving, setSaving] = useState(false);
  const [addItemOpen, setAddItemOpen] = useState(false);
  const [addClientOpen, setAddClientOpen] = useState(false);
  const [addClientStep, setAddClientStep] = useState<1 | 2>(1);
  const [newClientName, setNewClientName] = useState("");
  const [newClientContact, setNewClientContact] = useState("");
  const [addingClient, setAddingClient] = useState(false);
  const [newItemName, setNewItemName] = useState("");
  const [newItemUnit, setNewItemUnit] = useState("");
  const [newItemUnitError, setNewItemUnitError] = useState("");
  const [newItemReorderLevel, setNewItemReorderLevel] = useState("5");
  const [newItemSku, setNewItemSku] = useState("");
  const [addingItem, setAddingItem] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const quantityRef = useRef<HTMLInputElement>(null);
  const [pendingReceiveSelection, setPendingReceiveSelection] = useState<{ clientId: string; itemId: string } | null>(null);
  const syncingRef = useRef(false);

  const refreshQueue = useCallback(async (workspaceId?: string) => {
    const all = await inventoryDb.movements.toArray();
    const scoped = workspaceId ? all.filter((movement) => movement.workspaceId === workspaceId) : all;
    setMovements(scoped.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    setSyncFailed(scoped.some((movement) => movement.syncStatus === "failed"));
  }, []);

  const refreshCatalog = useCallback(async (user: User) => {
    if (!navigator.onLine) return null;
    const activeSession = await requireActiveSession(supabase);
    if (activeSession.user.id !== user.id) throw new InvalidSessionError();
    const { data: member, error: memberError } = await supabase
      .from("members")
      .select("workspace_id")
      .eq("user_id", user.id)
      .limit(1)
      .maybeSingle();
    if (memberError) throw memberError;
    if (!member) throw new Error("Your account isn't linked to a business yet. Ask the owner to add you.");

    const workspaceId = member.workspace_id as string;
    const [clientRows, itemRows, levelRows, movementRows] = await Promise.all([
      fetchAllPages(supabase.from("clients").select("id,workspace_id,name").eq("workspace_id", workspaceId).order("name").order("id")),
      fetchAllPages(supabase.from("items").select("id,workspace_id,client_id,name,sku,unit,reorder_level").eq("workspace_id", workspaceId).order("name").order("id")),
      fetchAllPages(supabase.from("stock_levels").select("item_id,on_hand").eq("workspace_id", workspaceId).order("item_id")),
      fetchAllPages(supabase.from("movements").select("id,workspace_id,item_id,user_id,type,qty,rider_id,run_id,source_movement_id,corrects_movement_id,note,reference,destination,amount_naira,created_at,device_time,cancels_dispatch").eq("workspace_id", workspaceId).order("id")),
    ]);

    const levelMap = new Map(levelRows.map((level) => [level.item_id, Number(level.on_hand)]));
    const cachedClients: CachedClient[] = clientRows.map((client) => ({
      id: client.id, workspaceId: client.workspace_id, name: client.name,
    }));
    const cachedItems: CachedItem[] = itemRows.map((item) => ({
      id: item.id,
      workspaceId: item.workspace_id,
      clientId: item.client_id,
      name: item.name,
      sku: item.sku,
      unit: item.unit,
      reorderLevel: Number(item.reorder_level),
      onHand: levelMap.get(item.id) ?? 0,
    }));
    const cachedMovements: LocalMovement[] = movementRows.map((movement) => ({
      id: movement.id, workspaceId: movement.workspace_id, itemId: movement.item_id, userId: movement.user_id,
      type: movement.type, qty: Number(movement.qty), riderId: movement.rider_id, runId: movement.run_id,
      sourceMovementId: movement.source_movement_id, correctsMovementId: movement.corrects_movement_id,
      amountNaira: movement.amount_naira === null ? null : Number(movement.amount_naira),
      reference: movement.reference, destination: movement.destination, note: movement.note,
      createdAt: movement.created_at, deviceTime: movement.device_time ?? movement.created_at,
      cancelsDispatch: movement.cancels_dispatch, syncStatus: "synced", includedInBase: true,
    }));

    await inventoryDb.transaction("rw", inventoryDb.clients, inventoryDb.items, inventoryDb.movements, inventoryDb.settings, async () => {
      await inventoryDb.clients.where("workspaceId").equals(workspaceId).delete();
      await inventoryDb.items.where("workspaceId").equals(workspaceId).delete();
      await inventoryDb.clients.bulkPut(cachedClients);
      await inventoryDb.items.bulkPut(cachedItems);
      await inventoryDb.movements.bulkPut(cachedMovements);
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
    try {
      const activeSession = await requireActiveSession(supabase);
      if (activeSession.user.id !== context.userId) throw new InvalidSessionError();
      const result = await syncPendingMovements(supabase, context, (message) => setSyncFailed(Boolean(message)));
      setSyncErrorDetail(result.errors[0] ?? "");
      if (result.failed) {
        setSaveError(SAVE_COPY.uploadFailed);
        setSaveErrorDetail(result.errors[0] ?? "");
      } else {
        setSyncFailed(false);
        setSaveError("");
        setSaveErrorDetail("");
      }
      const cachedItems = await inventoryDb.items.where("workspaceId").equals(context.workspaceId).toArray();
      setItems(cachedItems);
      await refreshQueue(context.workspaceId);
    } finally {
      syncingRef.current = false;
    }
  }, [refreshQueue, supabase]);

  useEffect(() => {
    let active = true;
    const hydrate = async () => {
      try {
        setOnline(navigator.onLine);
        const activeSession = navigator.onLine ? await requireActiveSession(supabase) : null;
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
        if (activeSession?.user && navigator.onLine) {
          const context = await refreshCatalog(activeSession.user);
          if (context) await syncQueue(context);
        } else if (!storedWorkspace) {
          setCatalogError("Connect once to load your client and product list for offline use.");
        }
      } catch (error) {
        if (active && redirectToSignIn(error)) {
          setClients([]); setItems([]); setIdentity(null); identityRef.current = null; setCatalogError("Please sign in again.");
        } else if (active) setCatalogError(navigator.onLine ? "Couldn't load the latest data. Try refreshing." : "No saved inventory on this phone yet.");
      }
    };

    const handleOnline = async () => {
      setOnline(true);
      try {
        const session = await requireActiveSession(supabase);
        const context = await refreshCatalog(session.user);
        if (context) await syncQueue(context);
      } catch (error) {
        if (redirectToSignIn(error)) {
          setClients([]); setItems([]); setIdentity(null); identityRef.current = null; setCatalogError("Please sign in again.");
        } else setCatalogError("Couldn't refresh the latest data. Your saved entry is still on this phone.");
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

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const clientId = params.get("clientId");
    const itemId = params.get("itemId");
    if (clientId && itemId) setPendingReceiveSelection({ clientId, itemId });
  }, []);

  useEffect(() => {
    if (!pendingReceiveSelection || !clients.some((client) => client.id === pendingReceiveSelection.clientId) || !items.some((item) => item.id === pendingReceiveSelection.itemId && item.clientId === pendingReceiveSelection.clientId)) return;
    setSelectedClientId(pendingReceiveSelection.clientId);
    setSelectedItemId(pendingReceiveSelection.itemId);
    setItemSearch(items.find((item) => item.id === pendingReceiveSelection.itemId)?.name ?? "");
    setPendingReceiveSelection(null);
    requestAnimationFrame(() => quantityRef.current?.focus());
  }, [clients, items, pendingReceiveSelection]);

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
  const saveDisabledReason = !identity ? "Your account is still loading."
    : !selectedClient ? "Choose a client to continue."
      : !selectedItem ? "Choose a product to continue."
        : !movementDate ? "Choose a movement date."
          : !quantity.trim() ? "Enter a quantity to continue."
            : invalidQuantity ? "Enter a whole quantity greater than zero."
              : "";
  const saveDisabledFieldId = !identity ? "" : !selectedClient ? "client" : !selectedItem ? "item-search" : !movementDate ? "movement-date" : !quantity.trim() || invalidQuantity ? "quantity" : "";
  const canSave = Boolean(!saveDisabledReason && !saving);
  const catalogPanelOpen = addClientOpen || addItemOpen;
  const addingFirstProduct = addClientOpen && addClientStep === 2;

  function chooseClient(clientId: string) {
    setSelectedClientId(clientId);
    setSelectedItemId("");
    setItemSearch("");
    setSaveError("");
    setSavedMessage("");
    setCatalogMessage("");
    requestAnimationFrame(() => searchRef.current?.focus());
  }

  function adjustQuantity(amount: number) {
    const next = Math.max(0, (Number(quantity) || 0) + amount);
    setQuantity(next === 0 ? "" : String(next));
    setSaveError("");
    setSavedMessage("");
  }

  function advanceClientSetup() {
    if (!newClientName.trim()) {
      setClientActionError("Enter a business name to continue."); setClientActionFieldId("new-client-name");
      return;
    }
    setClientActionError("");
    setClientActionFieldId(undefined);
    setAddClientStep(2);
  }

  async function addNewClient() {
    if (addClientStep !== 2) return;
    const productIssue = validateFirstProduct({ name: newItemName, unit: newItemUnit, reorderLevel: newItemReorderLevel });
    if (productIssue) {
      if (productIssue.field === "new-client-first-product-unit") setNewItemUnitError(productIssue.message);
      setClientActionError(productIssue.message);
      setClientActionFieldId(productIssue.field);
      return;
    }
    if (!identity) {
      setClientActionError("Setting up your account… Wait a moment, then try again."); setClientActionFieldId("new-client-name");
      return;
    }
    if (!navigator.onLine) {
      setClientActionError("Connect to the internet to save this client and product."); setClientActionFieldId("new-client-name");
      return;
    }
    setAddingClient(true);
    setClientActionError("");
    setSaveError("");
    try {
      const activeSession = await requireActiveSession(supabase);
      if (activeSession.user.id !== identity.userId) throw new InvalidSessionError();
      const { data: createdData, error: createError } = await supabase.rpc("create_client_with_first_product", {
        p_workspace_id: identity.workspaceId,
        p_client_name: newClientName.trim(),
        p_client_contact: newClientContact.trim(),
        p_product_name: newItemName.trim(),
        p_product_sku: newItemSku.trim() || null,
        p_product_unit: newItemUnit.trim(),
        p_reorder_level: Number(newItemReorderLevel),
      });
      if (createError) throw createError;
      const { client: newClientData, item: firstProductData } = createdData as {
        client: { id: string; workspace_id: string; name: string };
        item: { id: string; workspace_id: string; client_id: string; name: string; sku: string | null; unit: string; reorder_level: number };
      };
      const newClient: CachedClient = {
        id: newClientData.id,
        workspaceId: newClientData.workspace_id,
        name: newClientData.name,
      };
      const firstProduct: CachedItem = { id: firstProductData.id, workspaceId: firstProductData.workspace_id, clientId: firstProductData.client_id, name: firstProductData.name, sku: firstProductData.sku, unit: firstProductData.unit, reorderLevel: Number(firstProductData.reorder_level), onHand: 0 };
      await inventoryDb.clients.put(newClient);
      await inventoryDb.items.put(firstProduct);
      setClients((current) => [...current, newClient].sort((a, b) => a.name.localeCompare(b.name)));
      setItems((current) => [...current, firstProduct].sort((a, b) => a.name.localeCompare(b.name)));
      setSelectedClientId(newClient.id);
      setSelectedItemId(firstProduct.id);
      setItemSearch(firstProduct.name);
      setNewClientName("");
      setNewClientContact("");
      setNewItemName("");
      setNewItemSku("");
      setNewItemUnit("");
      setNewItemReorderLevel("5");
      setNewItemUnitError("");
      setAddClientOpen(false);
      setAddClientStep(1);
      setClientActionError("");
      setClientActionFieldId(undefined);
      setCatalogMessage("Client and product saved. Stock is 0 until you enter the quantity received below.");
      requestAnimationFrame(() => quantityRef.current?.focus());
      playActionFeedback();
    } catch (error) {
      if (redirectToSignIn(error)) {
        setClients([]); setItems([]); setIdentity(null); identityRef.current = null;
        setClientActionError("Please sign in again."); setClientActionDetail(formatErrorDetails(error));
      } else {
        setClientActionError("Couldn't save this client and product. Check the details and try again.");
        setClientActionDetail(formatErrorDetails(error));
        setClientActionFieldId("new-client-name");
      }
    } finally {
      setAddingClient(false);
    }
  }

  function cancelNewClientSetup() {
    setAddClientOpen(false);
    setAddClientStep(1);
    setNewClientName("");
    setNewClientContact("");
    setNewItemName("");
    setNewItemSku("");
    setNewItemUnit("");
    setNewItemReorderLevel("5");
    setNewItemUnitError("");
    setClientActionError("");
    setClientActionDetail("");
    setClientActionFieldId(undefined);
  }

  function renderFirstProductPanel() {
    if (!addingFirstProduct) return null;
    return <div className="mt-3 min-w-0 rounded-xl border border-border bg-slate-50 p-4" aria-label="Add first product">
      <div className="mb-3"><p className="text-sm font-semibold text-foreground">First product for {newClientName.trim()}</p><p className="mt-0.5 text-xs text-muted">The client and product will be saved together.</p></div>
      <div className="space-y-4">
        <div className="min-w-0"><label htmlFor="new-client-first-product-name" className="mb-1.5 block text-sm font-semibold">Product name</label><input id="new-client-first-product-name" autoFocus autoComplete="off" value={newItemName} onChange={(event) => { setNewItemName(event.target.value); setClientActionError(""); }} placeholder="Product name" className="h-12 w-full min-w-0 rounded-lg border border-border bg-white px-3 text-base" /></div>
        <div className="min-w-0"><label htmlFor="new-client-first-product-unit" className="mb-2 block text-sm font-semibold">Unit</label><div className="mb-2 flex flex-wrap gap-2">{["pieces", "bags", "cartons", "rolls"].map((unit) => <button key={unit} type="button" onClick={() => { setNewItemUnit(unit); setNewItemUnitError(""); }} className={`min-h-11 rounded-lg border px-3 text-sm font-medium ${newItemUnit === unit ? "border-primary bg-blue-50 text-primary" : "border-border bg-white"}`}>{unit}</button>)}</div><input id="new-client-first-product-unit" autoComplete="off" value={newItemUnit} maxLength={UNIT_LABEL_MAX_LENGTH} onChange={(event) => { setNewItemUnit(event.target.value); setNewItemUnitError(""); setClientActionError(""); }} placeholder="Or type a unit" aria-invalid={Boolean(newItemUnitError)} aria-describedby="new-client-first-product-unit-error" className="h-12 w-full min-w-0 rounded-lg border border-border bg-white px-3 text-base" />{newItemUnitError && <p id="new-client-first-product-unit-error" role="alert" className="mt-1 text-sm text-error">{newItemUnitError}</p>}</div>
        <div className="min-w-0"><label className="mb-2 block text-sm font-semibold">Low-stock alert</label><div className="grid grid-cols-[48px_minmax(0,1fr)_48px] gap-2"><button type="button" aria-label="Decrease low-stock alert" onClick={() => setNewItemReorderLevel(String(Math.max(0, Number(newItemReorderLevel || 0) - 1)))} className="min-h-12 rounded-lg border border-border bg-white"><Minus size={18} className="mx-auto" /></button><input id="new-client-first-product-alert" aria-label="Low-stock alert quantity" type="number" min="0" step="1" value={newItemReorderLevel} onChange={(event) => setNewItemReorderLevel(event.target.value)} className="h-12 w-full min-w-0 rounded-lg border border-border bg-white px-3 text-center" /><button type="button" aria-label="Increase low-stock alert" onClick={() => setNewItemReorderLevel(String(Number(newItemReorderLevel || 0) + 1))} className="min-h-12 rounded-lg border border-border bg-white"><Plus size={18} className="mx-auto" /></button></div></div>
        <details className="min-w-0"><summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-primary">More options</summary><div className="pt-2"><label htmlFor="new-client-first-product-code" className="mb-1.5 block text-sm font-medium">Product code</label><input id="new-client-first-product-code" autoComplete="off" value={newItemSku} onChange={(event) => setNewItemSku(event.target.value)} placeholder="Product code, optional" className="h-12 w-full min-w-0 rounded-lg border border-border bg-white px-3 text-base" /></div></details>
      </div>
      {clientActionError && <div className="mt-3"><ActionFeedback kind="error" message={clientActionError} details={clientActionDetail || undefined} fieldId={clientActionFieldId ?? "new-client-first-product-name"} onDismiss={() => { setClientActionError(""); setClientActionDetail(""); setClientActionFieldId(undefined); }} /></div>}
      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
        <button type="button" onClick={cancelNewClientSetup} className="min-h-12 rounded-lg px-4 text-sm font-medium text-muted hover:bg-white">Cancel</button>
        <button type="button" onClick={() => { setAddClientStep(1); setClientActionError(""); setClientActionDetail(""); setClientActionFieldId(undefined); }} disabled={addingClient} className="min-h-12 rounded-lg px-4 text-sm font-medium text-primary hover:bg-white disabled:opacity-60">Back</button>
        <button type="button" onClick={() => void addNewClient()} disabled={addingClient} title={addingClient ? "Saving client and product…" : undefined} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark disabled:cursor-wait disabled:opacity-60">{addingClient && <LoaderCircle size={15} className="animate-spin" />}{addingClient ? "Saving…" : "Save client and product"}</button>
      </div>
    </div>;
  }

  async function saveMovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave || !identity || !selectedItem) return;
    setSaving(true);
    setSaveError("");
    setSavedMessage("");
    const deviceTime = new Date().toISOString();
    const movementVerb = "Received";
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
      setQuantity("");
      setReference("");
      if (navigator.onLine) {
        await syncQueue(identity);
        const savedMovement = await inventoryDb.movements.get(movement.id);
        if (savedMovement?.syncStatus === "synced") {
          const updatedItem = await inventoryDb.items.get(selectedItem.id);
          setSavedMessage(`${movementVerb} ${formatQty(numericQty)} ${selectedItem.unit} of ${selectedItem.name}. ${formatQty(updatedItem?.onHand ?? onHand + numericQty)} ${selectedItem.unit} on hand.`);
          setSavedMessageKind("success");
          playActionFeedback();
        } else {
          setSaveError(`Saved on this phone. ${SAVE_COPY.uploadFailed}`);
          setSaveErrorDetail(savedMovement?.syncError ?? syncErrorDetail);
        }
      } else {
        setSavedMessage(SAVE_COPY.savedOffline);
        setSavedMessageKind("offline");
        playActionFeedback();
      }
    } catch (error) {
      if (redirectToSignIn(error)) {
        setClients([]); setItems([]); setIdentity(null); identityRef.current = null;
        setSaveError("Please sign in again."); setSaveErrorDetail(formatErrorDetails(error));
      } else {
        setSaveError("Could not save on this device. Check available storage and try again.");
        setSaveErrorDetail(formatErrorDetails(error));
      }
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
      setItemActionError("Your account is still loading. Wait a moment, then try again.");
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
      const activeSession = await requireActiveSession(supabase);
      if (activeSession.user.id !== identity.userId) throw new InvalidSessionError();
      const { data, error } = await supabase.from("items").insert({
        workspace_id: identity.workspaceId,
        client_id: selectedClient.id,
        name: newItemName.trim(),
        sku: newItemSku.trim() || null,
        unit: newItemUnit.trim(),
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
      setNewItemUnit("");
      setNewItemUnitError("");
      setNewItemReorderLevel("5");
      setAddItemOpen(false);
      setItemActionError("");
      setCatalogMessage("Product added. Stock is 0 until you enter the quantity received below.");
      requestAnimationFrame(() => quantityRef.current?.focus());
      playActionFeedback();
    } catch (error) {
      if (redirectToSignIn(error)) {
        setClients([]); setItems([]); setIdentity(null); identityRef.current = null;
        setItemActionError("Please sign in again."); setItemActionDetail(formatErrorDetails(error));
      } else {
        setItemActionError("Couldn't save this product. Check the details and try again.");
        setItemActionDetail(formatErrorDetails(error));
      }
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
      </div>

      {syncFailed && !saveError && <div className="mt-4"><ActionFeedback kind="error" message="Couldn't upload, tap to try again." details={syncErrorDetail || undefined} onDismiss={() => setSyncFailed(false)} actionLabel="Try again" onAction={() => { if (identity) void syncQueue(identity); }} /></div>}
      {catalogError && clients.length === 0 && <div role="status" className="mt-5 rounded-xl border border-border bg-white px-4 py-3 text-sm text-muted">{catalogError}</div>}

      <form onSubmit={saveMovement} className="mt-6 rounded-2xl border border-border bg-white p-4 shadow-[0_2px_12px_rgba(30,64,175,0.05)] sm:p-7 lg:p-8">
        <div className="grid gap-5 md:grid-cols-2 md:gap-x-6 md:gap-y-6">
          <section>
            <div className="mb-2"><label htmlFor="client" className="block text-sm font-semibold text-foreground">Client</label></div>
            {!addingFirstProduct && <div className="relative">
              <select id="client" value={selectedClientId} onChange={(event) => chooseClient(event.target.value)} required aria-invalid={saveDisabledFieldId === "client"} className={`h-13 w-full appearance-none rounded-xl border bg-white px-4 pr-11 text-base outline-none transition focus:border-primary focus:ring-4 focus:ring-blue-100 ${saveDisabledFieldId === "client" ? "border-primary ring-4 ring-blue-100" : "border-border"}`}>
                <option value="" disabled>Select a client business</option>
                {clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
              </select>
              <ChevronDown size={18} className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-muted" />
            </div>}
            {addingFirstProduct ? <div className="mt-2 flex min-h-11 min-w-0 items-center justify-between gap-2 rounded-lg bg-blue-50 px-3 text-sm"><span title={newClientName.trim()} className="min-w-0 truncate font-medium text-primary-dark">New client: {newClientName.trim()}</span><button type="button" onClick={() => { setAddClientStep(1); setClientActionError(""); setClientActionDetail(""); setClientActionFieldId(undefined); requestAnimationFrame(() => document.getElementById("new-client-name")?.focus()); }} className="min-h-10 shrink-0 rounded-lg px-2 font-semibold text-primary underline underline-offset-2">Edit</button></div> : <button type="button" onClick={() => { setAddItemOpen(false); setAddClientOpen((open) => !open); setAddClientStep(1); setNewClientName(""); setNewClientContact(""); setNewItemName(""); setNewItemSku(""); setNewItemUnit(""); setNewItemReorderLevel("5"); setNewItemUnitError(""); setClientActionError(""); setClientActionDetail(""); setSaveError(""); }} className="mt-1 inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-primary hover:bg-surface"><Plus size={16} />Add client</button>}
            {!addingFirstProduct && saveDisabledFieldId === "client" && <p className="mt-1.5 text-sm text-primary" role="status">{saveDisabledReason}</p>}
            {!addingFirstProduct && clients.length === 0 && !catalogError && <p className="mt-2 text-sm text-muted">No client businesses yet. Add the business whose products you want to track.</p>}
            {catalogMessage && <div className="mt-3"><ActionFeedback kind="success" message={catalogMessage} onDismiss={() => setCatalogMessage("")} /></div>}
            {addClientOpen && addClientStep === 1 && <div className="fixed inset-x-0 bottom-0 z-40 max-h-[90dvh] overflow-y-auto rounded-t-2xl border border-border bg-white p-4 shadow-2xl sm:static sm:mt-3 sm:max-h-none sm:rounded-xl sm:bg-slate-50 sm:p-4 sm:shadow-none">
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 sm:hidden" />
              <div className="mb-4"><p className="text-sm font-semibold text-foreground">{addClientStep === 1 ? "Add client" : "Add the first product"}</p><p className="mt-1 text-xs text-muted">{addClientStep === 1 ? "Enter the business details. Nothing is saved until the client and product are ready." : `For ${newClientName.trim()}. The client and first product are saved together.`}</p></div>
              {addClientStep === 1 ? <div className="space-y-4">
                <div><label htmlFor="new-client-name" className="mb-1.5 block text-sm font-semibold text-foreground">Business name</label><input id="new-client-name" autoFocus autoComplete="off" value={newClientName} onChange={(event) => { setNewClientName(event.target.value); setClientActionError(""); }} placeholder="Business name" className="h-12 w-full min-w-0 rounded-lg border border-border bg-white px-3 text-base outline-none focus:border-primary focus:ring-4 focus:ring-blue-100" /></div>
                <div><label htmlFor="new-client-contact" className="mb-1.5 block text-sm font-semibold text-foreground">Contact <span className="font-normal text-muted">optional</span></label><input id="new-client-contact" autoComplete="off" type="tel" inputMode="numeric" pattern="[0-9]{0,11}" maxLength={11} value={newClientContact} onChange={(event) => { setNewClientContact(event.target.value.replace(/\D/g, "").slice(0, 11)); setClientActionError(""); }} placeholder="Phone number, optional" className="h-12 w-full min-w-0 rounded-lg border border-border bg-white px-3 text-base outline-none focus:border-primary focus:ring-4 focus:ring-blue-100" /></div>
              </div> : <div className="space-y-4">
                <div><label htmlFor="new-client-first-product-name" className="mb-1.5 block text-sm font-semibold">Product name</label><input id="new-client-first-product-name" autoFocus autoComplete="off" value={newItemName} onChange={(event) => { setNewItemName(event.target.value); setClientActionError(""); }} placeholder="Product name" className="h-12 w-full min-w-0 rounded-lg border border-border bg-white px-3 text-base" /></div>
                <div><label htmlFor="new-client-first-product-unit" className="mb-2 block text-sm font-semibold">Unit</label><div className="mb-2 flex flex-wrap gap-2">{["pieces", "bags", "cartons", "rolls"].map((unit) => <button key={unit} type="button" onClick={() => { setNewItemUnit(unit); setNewItemUnitError(""); }} className={`min-h-11 rounded-lg border px-3 text-sm font-medium ${newItemUnit === unit ? "border-primary bg-blue-50 text-primary" : "border-border bg-white"}`}>{unit}</button>)}</div><input id="new-client-first-product-unit" autoComplete="off" value={newItemUnit} maxLength={UNIT_LABEL_MAX_LENGTH} onChange={(event) => { setNewItemUnit(event.target.value); setNewItemUnitError(""); setClientActionError(""); }} placeholder="Or type a unit" aria-invalid={Boolean(newItemUnitError)} aria-describedby="new-client-first-product-unit-error" className="h-12 w-full min-w-0 rounded-lg border border-border bg-white px-3 text-base" />{newItemUnitError && <p id="new-client-first-product-unit-error" role="alert" className="mt-1 text-sm text-error">{newItemUnitError}</p>}</div>
                <div><label className="mb-2 block text-sm font-semibold">Low-stock alert</label><div className="grid grid-cols-[48px_minmax(0,1fr)_48px] gap-2"><button type="button" aria-label="Decrease low-stock alert" onClick={() => setNewItemReorderLevel(String(Math.max(0, Number(newItemReorderLevel || 0) - 1)))} className="min-h-12 rounded-lg border border-border bg-white"><Minus size={18} className="mx-auto" /></button><input aria-label="Low-stock alert quantity" type="number" min="0" step="1" value={newItemReorderLevel} onChange={(event) => setNewItemReorderLevel(event.target.value)} className="h-12 w-full min-w-0 rounded-lg border border-border bg-white px-3 text-center" /><button type="button" aria-label="Increase low-stock alert" onClick={() => setNewItemReorderLevel(String(Number(newItemReorderLevel || 0) + 1))} className="min-h-12 rounded-lg border border-border bg-white"><Plus size={18} className="mx-auto" /></button></div></div>
                <details><summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-primary">More options</summary><div className="pt-2"><label htmlFor="new-client-first-product-code" className="mb-1.5 block text-sm font-medium">Product code</label><input id="new-client-first-product-code" autoComplete="off" value={newItemSku} onChange={(event) => setNewItemSku(event.target.value)} placeholder="Product code, optional" className="h-12 w-full min-w-0 rounded-lg border border-border bg-white px-3 text-base" /></div></details>
              </div>}
              {clientActionError && <div className="mt-3"><ActionFeedback kind="error" message={clientActionError} details={clientActionDetail || undefined} fieldId={clientActionFieldId ?? (addClientStep === 1 ? "new-client-name" : "new-client-first-product-name")} onDismiss={() => { setClientActionError(""); setClientActionDetail(""); setClientActionFieldId(undefined); }} /></div>}
              <div className="mt-3 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" onClick={cancelNewClientSetup} className="min-h-12 rounded-lg px-4 text-sm font-medium text-muted hover:bg-white">Cancel</button>
                <button type="button" onClick={advanceClientSetup} disabled={addingClient} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark disabled:cursor-wait disabled:opacity-60">Next: add the first product</button>
              </div>
            </div>}
            </section>

          <section>
            <div className="mb-2"><label htmlFor="item-search" className="block text-sm font-semibold text-foreground">Product</label></div>
            {addingFirstProduct ? <>
              <div role="status" className="flex min-h-[52px] min-w-0 items-center rounded-xl border border-primary bg-blue-50 px-4 py-3 text-sm font-medium leading-5 text-primary-dark">Adding the first product for {newClientName.trim()}</div>
              <p className="mt-2 text-sm text-muted">Adding a new client: {newClientName.trim()}</p>
              {renderFirstProductPanel()}
            </> : <>
            <div className="relative">
              <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
              <input ref={searchRef} id="item-search" type="search" autoComplete="off" value={itemSearch} onChange={(event) => { setItemSearch(event.target.value); setSelectedItemId(""); setSaveError(""); }} disabled={!selectedClientId} aria-invalid={saveDisabledFieldId === "item-search"} placeholder={selectedClient ? "Search product name or code" : "Add or choose a client business first"} className={`h-13 w-full rounded-xl border bg-white pl-11 pr-4 text-base outline-none transition placeholder:text-slate-400 focus:border-primary focus:ring-4 focus:ring-blue-100 disabled:bg-slate-50 ${saveDisabledFieldId === "item-search" ? "border-primary ring-4 ring-blue-100" : "border-border"}`} />
            </div>
            <button type="button" onClick={() => { setAddClientOpen(false); setAddItemOpen((open) => !open); setItemActionError(""); setSaveError(""); }} disabled={!selectedClientId} title={!selectedClientId ? "Save or choose a client business first" : undefined} className="mt-1 inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-primary hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50"><Plus size={16} />Add product</button>
            {saveDisabledFieldId === "item-search" && <p className="mt-1.5 text-sm text-primary" role="status">{saveDisabledReason}</p>}
            {selectedClientId && !selectedItem && <div className="mt-2 max-h-52 overflow-y-auto rounded-xl border border-border bg-white">
              {matchingItems.length ? matchingItems.map((item) => <button key={item.id} type="button" onClick={() => { setSelectedItemId(item.id); setItemSearch(item.name); setSaveError(""); requestAnimationFrame(() => quantityRef.current?.focus()); }} className="flex min-h-12 w-full items-center justify-between gap-3 border-b border-border px-4 text-left last:border-b-0 hover:bg-surface"><span className="min-w-0"><span className="block truncate text-sm font-medium text-foreground">{item.name}</span><span className="block text-xs text-muted">{item.sku ? `${item.sku} · ${item.unit}` : item.unit}</span></span><span className="shrink-0 text-xs text-muted">{formatQty(item.onHand)} on hand</span></button>) : <div className="px-4 py-3"><p className="text-sm font-medium text-foreground">{clientItems.length === 0 ? `No products for ${selectedClient?.name} yet.` : "No products match your search."}</p><p className="mt-1 text-xs text-muted">{clientItems.length === 0 ? "Use “Add product” to create the first one." : "Try a different product name or code."}</p></div>}
            </div>}

            {addItemOpen && selectedClient && <div className="mt-3 min-w-0 rounded-xl border border-border bg-slate-50 p-4">
              <div className="mb-3"><p className="text-sm font-semibold text-foreground">Add product for {selectedClient.name}</p><p className="mt-0.5 text-xs text-muted">Products are tracked separately for each client business.</p></div>
              <div className="space-y-4">
                <div className="min-w-0"><label htmlFor="new-item-name" className="mb-1.5 block text-sm font-semibold">Product name</label><input id="new-item-name" autoFocus autoComplete="off" value={newItemName} onChange={(event) => { setNewItemName(event.target.value); setItemActionError(""); }} placeholder="Product name" className="h-12 w-full min-w-0 rounded-lg border border-border px-3 text-base outline-none focus:border-primary" /><p className="mt-1 text-xs text-muted">Use the name your team recognizes.</p></div>
                <div className="min-w-0"><label htmlFor="new-item-unit" className="mb-1.5 block text-sm font-semibold">Unit</label><div className="mb-2 flex flex-wrap gap-2">{["pieces", "bags", "cartons", "rolls"].map((unit) => <button key={unit} type="button" onClick={() => { setNewItemUnit(unit); setNewItemUnitError(""); }} className={`min-h-12 rounded-lg border px-3 text-sm font-medium ${newItemUnit === unit ? "border-primary bg-blue-50 text-primary" : "border-border bg-white text-slate-700"}`}>{unit}</button>)}</div><input id="new-item-unit" autoComplete="off" value={newItemUnit} maxLength={UNIT_LABEL_MAX_LENGTH} onChange={(event) => { setNewItemUnit(event.target.value); setNewItemUnitError(""); setItemActionError(""); }} placeholder="Or type a unit" aria-invalid={Boolean(newItemUnitError)} aria-describedby="new-item-unit-hint new-item-unit-error" className="h-12 w-full min-w-0 rounded-lg border border-border px-3 text-base outline-none focus:border-primary" /><p id="new-item-unit-hint" className="mt-1 text-xs text-muted">The label for counting this product.</p>{newItemUnitError && <p id="new-item-unit-error" role="alert" className="mt-1 text-sm text-error">{newItemUnitError}</p>}</div>
                <div className="min-w-0"><label htmlFor="new-item-reorder-level" className="mb-1.5 block text-sm font-semibold text-foreground">Low-stock alert</label><div className="grid grid-cols-[48px_minmax(0,1fr)_48px] gap-2"><button type="button" aria-label="Decrease low-stock alert" onClick={() => setNewItemReorderLevel(String(Math.max(0, Number(newItemReorderLevel || 0) - 1)))} className="min-h-12 rounded-lg border border-border"><Minus size={18} className="mx-auto" /></button><input id="new-item-reorder-level" type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" value={newItemReorderLevel} onChange={(event) => { const next = event.target.value; if (next === "" || /^\d+$/.test(next)) setNewItemReorderLevel(next); setItemActionError(""); }} className="h-12 w-full min-w-0 rounded-lg border border-border px-3 text-center text-base" /><button type="button" aria-label="Increase low-stock alert" onClick={() => setNewItemReorderLevel(String(Number(newItemReorderLevel || 0) + 1))} className="min-h-12 rounded-lg border border-border"><Plus size={18} className="mx-auto" /></button></div><p className="mt-1 text-xs text-muted">Alert when on hand reaches this amount.</p></div>
                <details className="min-w-0 sm:col-span-2"><summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold text-primary">More options</summary><div className="mt-2"><label htmlFor="new-item-code" className="mb-1.5 block text-sm font-semibold">Product code (optional)</label><input id="new-item-code" autoComplete="off" value={newItemSku} onChange={(event) => { setNewItemSku(event.target.value); setItemActionError(""); }} placeholder="e.g. SKU-001" aria-describedby="new-item-code-hint" className="h-12 w-full min-w-0 rounded-lg border border-border px-3 text-base outline-none focus:border-primary" /><p id="new-item-code-hint" className="mt-1 text-xs text-muted">A code you use to identify this product.</p></div></details>
              </div>
              {itemActionError && <div className="mt-3"><ActionFeedback kind="error" message={itemActionError} details={itemActionDetail || undefined} fieldId="new-item-name" onDismiss={() => { setItemActionError(""); setItemActionDetail(""); }} /></div>}
              <div className="mt-4 flex flex-col gap-2"><button type="button" onClick={() => void addNewItem()} disabled={addingItem} title={addingItem ? "Saving product…" : undefined} className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-base font-semibold text-white hover:bg-primary-dark disabled:cursor-wait disabled:opacity-60">{addingItem && <LoaderCircle size={15} className="animate-spin" />}{addingItem ? "Saving product..." : "Save product"}</button><button type="button" onClick={() => setAddItemOpen(false)} className="min-h-12 text-sm font-medium text-primary underline underline-offset-2">Cancel</button></div>
            </div>}
            </>}
          </section>

          {selectedItem && <section aria-live="polite" className="flex items-center justify-between gap-4 rounded-xl border border-border bg-blue-50 px-4 py-3.5 sm:px-5 md:col-span-2">
            <div><p className="text-xs font-medium text-muted">Current on-hand · {selectedClient?.name}</p><p className="mt-0.5 text-sm font-semibold text-foreground">{selectedItem.name}</p></div>
            <p className="shrink-0 text-lg font-semibold text-primary-dark">{formatQty(onHand)} <span className="text-xs font-medium text-muted">{selectedItem.unit}</span></p>
          </section>}

          <section inert={catalogPanelOpen} className={`md:col-span-2 ${catalogPanelOpen ? "opacity-40" : ""}`}>
            {catalogPanelOpen && <p className="mb-2 text-sm font-medium text-muted">Finish saving or cancel the product form before entering received stock.</p>}
            <label htmlFor="quantity" className="mb-2 block text-sm font-semibold text-foreground">{type === "in" ? "Quantity received" : "Quantity going out"}</label>
            <div className="grid max-w-3xl grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-2 sm:grid-cols-[52px_minmax(0,1fr)_52px] sm:gap-3">
              <button type="button" aria-label="Decrease quantity by one" onClick={() => adjustQuantity(-1)} disabled={catalogPanelOpen || !quantity || Number(quantity) <= 0 || saving} className="flex h-12 items-center justify-center rounded-xl border border-border text-foreground transition hover:bg-surface disabled:cursor-not-allowed disabled:opacity-40 sm:h-[58px]"><Minus size={19} /></button>
              <div className="relative">
                <input ref={quantityRef} id="quantity" type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" value={quantity} disabled={catalogPanelOpen} onChange={(event) => { const next = event.target.value; if (next === "" || /^\d+$/.test(next)) setQuantity(next); setSaveError(""); setSavedMessage(""); }} placeholder="0" aria-invalid={invalidQuantity} className={`h-12 w-full rounded-xl border bg-blue-50 px-4 pr-20 text-center text-2xl font-bold text-primary-dark outline-none transition focus:ring-4 focus:ring-blue-100 disabled:cursor-not-allowed sm:h-[58px] ${invalidQuantity ? "border-error ring-4 ring-red-100" : "border-primary"}`} />
                {selectedItem && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted">{selectedItem.unit}</span>}
              </div>
              <button type="button" aria-label="Increase quantity by one" onClick={() => adjustQuantity(1)} disabled={catalogPanelOpen || saving} className="flex h-12 items-center justify-center rounded-xl border border-border text-foreground transition hover:bg-surface disabled:cursor-not-allowed disabled:opacity-40 sm:h-[58px]"><Plus size={19} /></button>
            </div>
            {exceedsStock && <p role="alert" className="mt-2 flex items-start gap-2 text-sm font-medium text-error"><AlertCircle size={17} className="mt-0.5 shrink-0" />Only {formatQty(onHand)} {selectedItem?.unit} on hand. Reduce the quantity to continue.</p>}
            {invalidQuantity && !exceedsStock && <p className="mt-2 text-sm text-error">Enter a whole number greater than zero.</p>}
            {saveDisabledFieldId === "quantity" && !invalidQuantity && <p className="mt-2 text-sm text-primary" role="status">{saveDisabledReason}</p>}
          </section>

          <section inert={catalogPanelOpen} className={`grid gap-4 sm:grid-cols-2 md:col-span-2 ${catalogPanelOpen ? "opacity-40" : ""}`}>
            <div>
              <label htmlFor="movement-date" className="mb-2 block text-sm font-semibold text-foreground">Movement date</label>
              <input id="movement-date" type="date" autoComplete="off" value={movementDate} disabled={catalogPanelOpen} onChange={(event) => setMovementDate(event.target.value)} aria-invalid={saveDisabledFieldId === "movement-date"} className={`h-12 w-full rounded-xl border px-4 text-base outline-none transition focus:border-primary focus:ring-4 focus:ring-blue-100 disabled:cursor-not-allowed ${saveDisabledFieldId === "movement-date" ? "border-primary ring-4 ring-blue-100" : "border-border"}`} />
              <p className="mt-1.5 text-xs text-muted">Defaults to today. Choose an earlier date for late entries.</p>
              {saveDisabledFieldId === "movement-date" && <p className="mt-1.5 text-sm text-primary" role="status">{saveDisabledReason}</p>}
            </div>
            <div>
              <label htmlFor="reference" className="mb-2 block text-sm font-semibold text-foreground">Waybill / Reference <span className="font-normal text-muted">· optional</span></label>
              <input id="reference" autoComplete="off" value={reference} onChange={(event) => setReference(event.target.value)} placeholder="Waybill or reference number" className="h-12 w-full rounded-xl border border-border px-4 text-base outline-none transition focus:border-primary focus:ring-4 focus:ring-blue-100" />
            </div>
          </section>
        </div>

        {catalogError && clients.length > 0 && <p className="mt-3 text-xs text-muted">Using saved data on this phone. {catalogError}</p>}
        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
          <button type="submit" disabled={!canSave || catalogPanelOpen} title={catalogPanelOpen ? "Finish or cancel the product form first" : saveDisabledReason || undefined} className={`flex min-h-[58px] w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 text-base font-semibold text-white shadow-sm transition hover:bg-primary-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:bg-slate-300 sm:w-auto sm:min-w-72 ${catalogPanelOpen ? "opacity-40" : ""}`}>
            {saving ? <LoaderCircle size={19} className="animate-spin" /> : <Check size={19} />}
            {saving ? "Saving…" : "Save receipt"}
          </button>
          {saveError && <ActionFeedback kind="error" message={saveError} details={saveErrorDetail || undefined} onDismiss={() => { setSaveError(""); setSaveErrorDetail(""); }} actionLabel={syncFailed ? "Couldn't upload, tap to try again" : undefined} onAction={syncFailed ? () => { if (identity) void syncQueue(identity); } : undefined} />}
          {savedMessage && <ActionFeedback kind={savedMessageKind} message={savedMessage} onDismiss={() => setSavedMessage("")} />}
        </div>
        <p className="mt-3 text-center text-xs text-muted">Your saved entries will upload when you’re back online.</p>
      </form>
      <p className="mt-4 flex items-center justify-center gap-1.5 text-center text-xs text-muted">{online ? <Cloud size={14} /> : <WifiOff size={14} />} After saving, the client stays selected for your next entry.</p>
    </div>
  );
}
