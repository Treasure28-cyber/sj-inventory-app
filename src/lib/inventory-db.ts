import Dexie, { type Table } from "dexie";

export interface CachedClient {
  id: string;
  workspaceId: string;
  name: string;
}

export interface CachedItem {
  id: string;
  workspaceId: string;
  clientId: string;
  name: string;
  sku: string | null;
  unit: string;
  reorderLevel: number;
  onHand: number;
}

export interface CachedRider {
  id: string;
  workspaceId: string;
  name: string;
  active: boolean;
}

export interface CachedRun {
  id: string;
  workspaceId: string;
  riderId: string;
  reference: string | null;
  createdAt: string;
}

export type SyncStatus = "pending" | "syncing" | "failed" | "synced";

export interface LocalMovement {
  id: string;
  workspaceId: string;
  itemId: string;
  userId: string;
  type: "in" | "out" | "return" | "adjust";
  riderId?: string | null;
  runId?: string | null;
  runLineId?: string | null;
  deliveredQty?: number;
  amountNaira?: number | null;
  sourceMovementId?: string | null;
  correctsMovementId?: string | null;
  cancelsDispatch?: boolean;
  qty: number;
  reference: string | null;
  destination: string | null;
  note: string | null;
  createdAt: string;
  deviceTime: string;
  syncStatus: SyncStatus;
  syncError?: string;
  includedInBase: boolean;
}

export interface LocalSettlement {
  id: string;
  workspaceId: string;
  dispatchLineId: string;
  returnQty: number;
  deliveredDelta: number;
  returnMovementId: string;
  deliveryEventId: string;
  deviceTime: string;
  correctsEventId: string | null;
  reason: string | null;
  createdAt: string;
  syncStatus: SyncStatus;
  syncError?: string;
}

interface CachedSetting {
  key: string;
  value: string;
}

class InventoryDatabase extends Dexie {
  clients!: Table<CachedClient, string>;
  items!: Table<CachedItem, string>;
  riders!: Table<CachedRider, string>;
  runs!: Table<CachedRun, string>;
  movements!: Table<LocalMovement, string>;
  settlements!: Table<LocalSettlement, string>;
  settings!: Table<CachedSetting, string>;

  constructor() {
    super("sj-inventory");
    this.version(1).stores({
      clients: "id, workspaceId",
      items: "id, workspaceId, clientId",
      movements: "id, workspaceId, itemId, syncStatus, createdAt",
      settings: "key",
    });
    this.version(2).stores({
      clients: "id, workspaceId",
      items: "id, workspaceId, clientId",
      riders: "id, workspaceId, active",
      movements: "id, workspaceId, itemId, riderId, runId, syncStatus, createdAt",
      settings: "key",
    });
    this.version(3).stores({
      clients: "id, workspaceId",
      items: "id, workspaceId, clientId",
      riders: "id, workspaceId, active",
      runs: "id, workspaceId, riderId, createdAt",
      movements: "id, workspaceId, itemId, riderId, runId, syncStatus, createdAt",
      settings: "key",
    });
    this.version(4).stores({
      clients: "id, workspaceId",
      items: "id, workspaceId, clientId",
      riders: "id, workspaceId, active",
      runs: "id, workspaceId, riderId, createdAt",
      movements: "id, workspaceId, itemId, riderId, runId, syncStatus, createdAt",
      settlements: "id, workspaceId, syncStatus, createdAt",
      settings: "key",
    });
  }
}

export const inventoryDb = new InventoryDatabase();
