import type { SupabaseClient } from "@supabase/supabase-js";
import { inventoryDb, type LocalMovement } from "./inventory-db";

export interface SyncIdentity {
  workspaceId: string;
  userId: string;
}

export interface MovementSyncResult {
  synced: number;
  failed: number;
  errors: string[];
}

function describeSyncError(error: unknown): string {
  if (error && typeof error === "object") {
    const value = error as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown };
    return [value.code, value.message, value.details, value.hint]
      .filter((part): part is string => typeof part === "string" && part.length > 0)
      .join(" — ") || "Unknown database error";
  }
  return error instanceof Error ? error.message : String(error);
}

function signedQty(movement: LocalMovement) {
  if (movement.type === "out") return -movement.qty;
  return movement.qty;
}

export async function syncPendingMovements(
  supabase: SupabaseClient,
  identity: SyncIdentity,
  onFailure: (message: string | null) => void,
): Promise<MovementSyncResult> {
  const queued = await inventoryDb.movements
    .where("workspaceId")
    .equals(identity.workspaceId)
    .filter((movement) => movement.syncStatus === "pending" || movement.syncStatus === "failed")
    .sortBy("createdAt");

  let synced = 0;
  const errors: string[] = [];
  for (const movement of queued) {
    await inventoryDb.movements.update(movement.id, { syncStatus: "syncing", syncError: undefined });
    try {
      if (movement.runId && movement.type === "out") {
        const { error: runError } = await supabase.from("dispatch_runs").upsert({
          id: movement.runId,
          workspace_id: movement.workspaceId,
          rider_id: movement.riderId,
          reference: movement.reference,
          created_at: movement.createdAt,
        }, { onConflict: "id", ignoreDuplicates: true });
        if (runError) throw runError;
      }
      const { data, error } = await supabase
        .from("movements")
        .upsert({
          id: movement.id,
          workspace_id: movement.workspaceId,
          item_id: movement.itemId,
          user_id: movement.userId,
          type: movement.type,
          qty: movement.qty,
          rider_id: movement.riderId ?? null,
          run_id: movement.runId ?? null,
          amount_naira: movement.amountNaira ?? null,
          source_movement_id: movement.sourceMovementId ?? null,
          reference: movement.reference,
          destination: movement.destination,
          note: movement.note,
          created_at: movement.createdAt,
          device_time: movement.deviceTime,
        }, { onConflict: "id", ignoreDuplicates: true })
        .select("id");

      if (error) throw error;

      if (movement.runId && movement.type === "out") {
        const { error: lineError } = await supabase.from("dispatch_run_lines").upsert({
          workspace_id: movement.workspaceId,
          run_id: movement.runId,
          movement_id: movement.id,
        }, { onConflict: "workspace_id,movement_id", ignoreDuplicates: true });
        if (lineError) throw lineError;
      }

      if (data?.length) {
        await inventoryDb.transaction("rw", inventoryDb.movements, inventoryDb.items, async () => {
          const item = await inventoryDb.items.get(movement.itemId);
          if (item) await inventoryDb.items.put({ ...item, onHand: item.onHand + signedQty(movement) });
          await inventoryDb.movements.update(movement.id, { syncStatus: "synced", syncError: undefined, includedInBase: true });
        });
        synced += 1;
      } else {
        // A retry may conflict with a row written before a lost response. Refresh the server balance.
        const { data: level } = await supabase
          .from("stock_levels")
          .select("on_hand")
          .eq("workspace_id", movement.workspaceId)
          .eq("item_id", movement.itemId)
          .maybeSingle();
        await inventoryDb.transaction("rw", inventoryDb.movements, inventoryDb.items, async () => {
          const item = await inventoryDb.items.get(movement.itemId);
          if (item && level) await inventoryDb.items.put({ ...item, onHand: Number(level.on_hand) });
          await inventoryDb.movements.update(movement.id, {
            syncStatus: "synced",
            syncError: undefined,
            includedInBase: Boolean(level),
          });
        });
        synced += 1;
      }
    } catch (error) {
      const description = describeSyncError(error);
      errors.push(description);
      await inventoryDb.movements.update(movement.id, {
        syncStatus: "failed",
        syncError: description,
      });
    }
  }

  onFailure(errors.length ? `One or more movements failed to sync: ${errors[0]}` : null);
  return { synced, failed: errors.length, errors };
}
