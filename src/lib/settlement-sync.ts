import type { SupabaseClient } from "@supabase/supabase-js";
import { inventoryDb, type LocalSettlement } from "./inventory-db";
import { formatErrorDetails } from "./error-details";

type SettlementInput = Omit<LocalSettlement, "id" | "returnMovementId" | "deliveryEventId" | "deviceTime" | "createdAt" | "syncStatus" | "syncError">;

export function createSettlementRequest(input: SettlementInput, now = new Date()) : LocalSettlement {
  const deviceTime = now.toISOString();
  return {
    ...input,
    id: crypto.randomUUID(),
    returnMovementId: crypto.randomUUID(),
    deliveryEventId: crypto.randomUUID(),
    deviceTime,
    createdAt: deviceTime,
    syncStatus: "pending",
  };
}

export interface SettlementSyncResult { synced: number; failed: number; errors: string[] }

export async function syncPendingSettlements(
  supabase: SupabaseClient,
  workspaceId: string,
  db = inventoryDb,
): Promise<SettlementSyncResult> {
  const queued = await db.settlements.where("workspaceId").equals(workspaceId)
    .filter((row) => row.syncStatus === "pending" || row.syncStatus === "failed").sortBy("createdAt");
  let synced = 0;
  const errors: string[] = [];
  for (const row of queued) {
    await db.settlements.update(row.id, { syncStatus: "syncing", syncError: undefined });
    try {
      const { error } = await supabase.rpc("record_dispatch_settlement", {
        p_workspace_id: row.workspaceId,
        p_dispatch_line_id: row.dispatchLineId,
        p_return_qty: row.returnQty,
        p_delivered_delta: row.deliveredDelta,
        p_return_movement_id: row.returnMovementId,
        p_delivery_event_id: row.deliveryEventId,
        p_device_time: row.deviceTime,
        p_corrects_event_id: row.correctsEventId,
        p_reason: row.reason,
      });
      if (error) throw error;
      await db.settlements.delete(row.id);
      synced += 1;
    } catch (error) {
      const description = formatErrorDetails(error);
      errors.push(description);
      await db.settlements.update(row.id, { syncStatus: "failed", syncError: description });
    }
  }
  return { synced, failed: errors.length, errors };
}
