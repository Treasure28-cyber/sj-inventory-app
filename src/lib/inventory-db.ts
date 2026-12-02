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

export type SyncStatus = "pending" | "syncing" | "failed" | "synced";

export interface LocalMovement {
  id: string;
  workspaceId: string;
  itemId: string;
  userId: string;
  type: "in" | "out" | "adjust";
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

interface CachedSetting {
  key: string;
  value: string;
}

class InventoryDatabase extends Dexie {
  clients!: Table<CachedClient, string>;
  items!: Table<CachedItem, string>;
  movements!: Table<LocalMovement, string>;
  settings!: Table<CachedSetting, string>;

  constructor() {
    super("sj-inventory");
    this.version(1).stores({
      clients: "id, workspaceId",
      items: "id, workspaceId, clientId",
      movements: "id, workspaceId, itemId, syncStatus, createdAt",
      settings: "key",
    });
  }
}

export const inventoryDb = new InventoryDatabase();
