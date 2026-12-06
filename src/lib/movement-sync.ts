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

function matchesPayload(row: unknown, payload: Record<string, unknown>) {
  if (!row || typeof row !== "object") return false;
  const record = row as Record<string, unknown>;
  return Object.entries(payload).every(([key, expected]) => {
    const actual = record[key];
    if (typeof expected === "number") return Number(actual) === expected;
    if (typeof expected === "string" && key.endsWith("_at") && typeof actual === "string") {
      return Date.parse(actual) === Date.parse(expected);
    }
    return actual === expected;
  });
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

async function insertOrConfirmDuplicate(
  insert: PromiseLike<{ error: { code?: string; message: string } | null }>,
  confirmDuplicate: () => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  description: string,
) {
  const { error } = await insert;
  if (!error) return false;
  if (error.code !== "23505") throw error;

  // Inserts are idempotent by UUID. Confirm the prior row before treating a
  // unique-key collision as a successful retry; this avoids requiring UPDATE.
  const existing = await confirmDuplicate();
  if (existing.error) throw existing.error;
  if (!existing.data) throw new Error(`${description} already exists with different data.`);
  return true;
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
        const run = {
          id: movement.runId,
          workspace_id: movement.workspaceId,
          rider_id: movement.riderId,
          reference: movement.reference,
          created_at: movement.createdAt,
        };
        await insertOrConfirmDuplicate(
          supabase.from("dispatch_runs").insert(run),
          async () => {
            const { data, error } = await supabase.from("dispatch_runs").select("*").eq("id", movement.runId!).maybeSingle();
            return { data: matchesPayload(data, run) ? data : null, error };
          },
          "Dispatch run",
        );
      }
      const payload = {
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
          corrects_movement_id: movement.correctsMovementId ?? null,
          cancels_dispatch: movement.cancelsDispatch ?? false,
          reference: movement.reference,
          destination: movement.destination,
          note: movement.note,
          created_at: movement.createdAt,
          device_time: movement.deviceTime,
        };
      const duplicateMovement = await insertOrConfirmDuplicate(
        supabase.from("movements").insert(payload).select("id"),
        async () => {
          const { data, error } = await supabase.from("movements").select("*").eq("id", movement.id).maybeSingle();
          return { data: matchesPayload(data, payload) ? data : null, error };
        },
        "Movement",
      );

      if (movement.runId && movement.type === "out") {
        const line = {
          workspace_id: movement.workspaceId,
          run_id: movement.runId,
          movement_id: movement.id,
        };
        await insertOrConfirmDuplicate(
          supabase.from("dispatch_run_lines").insert(line),
          () => supabase.from("dispatch_run_lines").select("movement_id")
            .eq("workspace_id", movement.workspaceId).eq("run_id", movement.runId!).eq("movement_id", movement.id).maybeSingle(),
          "Dispatch run line",
        );
      }

      if (!duplicateMovement) {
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
