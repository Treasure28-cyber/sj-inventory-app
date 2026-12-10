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

export interface SettlementSyncResult { synced: number; failed: number; permanentFailures: number; errors: string[] }

const PERMANENT_CODES = ["23505", "23514", "23503", "23502", "22P02"];

async function settlementAlreadySaved(supabase: SupabaseClient, row: LocalSettlement) {
  try {
    const [lineResult, eventResult, returnResult] = await Promise.all([
      supabase.from("dispatch_run_lines").select("id,workspace_id,movement_id").eq("id", row.dispatchLineId).eq("workspace_id", row.workspaceId).maybeSingle(),
      supabase.from("dispatch_delivery_events").select("id,workspace_id,dispatch_line_id,qty_delta,event_type,corrects_event_id,reason").eq("id", row.deliveryEventId).eq("workspace_id", row.workspaceId).maybeSingle(),
      row.returnQty > 0
        ? supabase.from("movements").select("id,workspace_id,type,qty,source_movement_id").eq("id", row.returnMovementId).eq("workspace_id", row.workspaceId).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
    if (lineResult.error || eventResult.error || returnResult.error || !lineResult.data || !eventResult.data) return false;
    const event = eventResult.data as Record<string, unknown>;
    const expectedEventType = row.reason !== null ? "correction" : row.deliveredDelta > 0 ? "delivery" : "close";
    const eventMatches = event.id === row.deliveryEventId
      && event.workspace_id === row.workspaceId
      && event.dispatch_line_id === row.dispatchLineId
      && Number(event.qty_delta) === row.deliveredDelta
      && event.event_type === expectedEventType
      && (event.corrects_event_id ?? null) === row.correctsEventId
      && (event.reason ?? null) === row.reason;
    if (!eventMatches) return false;
    if (row.returnQty === 0) return true;
    if (!returnResult.data) return false;
    const movement = returnResult.data as Record<string, unknown>;
    const line = lineResult.data as Record<string, unknown>;
    return movement.id === row.returnMovementId
      && movement.workspace_id === row.workspaceId
      && movement.type === "return"
      && Number(movement.qty) === row.returnQty
      && movement.source_movement_id === line.movement_id;
  } catch {
    return false;
  }
}

export async function syncPendingSettlements(
  supabase: SupabaseClient,
  workspaceId: string,
  db = inventoryDb,
): Promise<SettlementSyncResult> {
  const queued = await db.settlements.where("workspaceId").equals(workspaceId)
    .filter((row) => row.syncStatus === "pending" || row.syncStatus === "failed" && !PERMANENT_CODES.some((code) => row.syncError?.includes(code))).sortBy("createdAt");
  let synced = 0;
  let permanentFailures = 0;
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
      if (await settlementAlreadySaved(supabase, row)) {
        await db.settlements.delete(row.id);
        synced += 1;
        continue;
      }
      const description = formatErrorDetails(error);
      errors.push(description);
      const permanent = PERMANENT_CODES.some((code) => description.includes(code));
      if (permanent) permanentFailures += 1;
      await db.settlements.update(row.id, { syncStatus: "failed", syncError: description });
    }
  }
  return { synced, failed: errors.length, permanentFailures, errors };
}

export async function discardFailedSettlements(workspaceId: string, db = inventoryDb) {
  const failed = await db.settlements.where("workspaceId").equals(workspaceId)
    .filter((row) => row.syncStatus === "failed" && PERMANENT_CODES.some((code) => row.syncError?.includes(code))).toArray();
  for (const row of failed) await db.settlements.delete(row.id);
  return failed.length;
}
