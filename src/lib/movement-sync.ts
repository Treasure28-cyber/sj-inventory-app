import type { SupabaseClient } from "@supabase/supabase-js";
import { inventoryDb, type LocalMovement } from "./inventory-db";
import { formatErrorDetails } from "./error-details";

export interface SyncIdentity {
  workspaceId: string;
  userId: string;
}

export interface MovementSyncResult {
  synced: number;
  failed: number;
  errors: string[];
  permanentFailures: number;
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

const BUSINESS_FIELDS = [
  "type", "item_id", "qty", "rider_id", "run_id", "source_movement_id", "destination", "amount_naira",
] as const;

function differingBusinessFields(row: unknown, payload: Record<string, unknown>) {
  if (!row || typeof row !== "object") return BUSINESS_FIELDS.map((field) => `${field}: missing server record`);
  const record = row as Record<string, unknown>;
  return BUSINESS_FIELDS.flatMap((field) => {
    const expected = payload[field];
    const actual = record[field];
    const equal = field === "qty" || field === "amount_naira"
      ? (actual === null || actual === undefined ? actual : Number(actual)) === (expected === null || expected === undefined ? expected : Number(expected))
      : actual === expected;
    return equal ? [] : [`${field}: server ${JSON.stringify(actual)}, phone ${JSON.stringify(expected)}`];
  });
}

function describeSyncError(error: unknown): string {
  return formatErrorDetails(error);
}

function postgresErrorCode(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const record = error as Record<string, unknown>;
  const ownCode = typeof record.code === "string" ? record.code : "";
  if (ownCode) return ownCode;
  for (const key of ["cause", "error", "details"]) {
    const nested = record[key];
    if (nested && typeof nested === "object") {
      const code = (nested as Record<string, unknown>).code;
      if (typeof code === "string") return code;
    }
  }
  return "";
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

export function confirmMovementBusinessFields(row: unknown, payload: Record<string, unknown>) {
  const differences = differingBusinessFields(row, payload);
  if (differences.length) throw new Error(`Movement already exists with different data. Differing fields: ${differences.join("; ")}`);
  return true;
}

export async function syncPendingMovements(
  supabase: SupabaseClient,
  identity: SyncIdentity,
  onFailure: (message: string | null) => void,
  db = inventoryDb,
): Promise<MovementSyncResult> {
  const queued = await db.movements
    .where("workspaceId")
    .equals(identity.workspaceId)
    .filter((movement) => movement.syncStatus === "pending" || movement.syncStatus === "failed")
    .sortBy("createdAt");

  let synced = 0;
  let permanentFailures = 0;
  const errors: string[] = [];
  for (const movement of queued) {
    let durableMovement = movement;
    if (movement.type === "out" && movement.runId && !movement.runLineId) {
      durableMovement = { ...movement, runLineId: crypto.randomUUID() };
      await db.movements.update(movement.id, { runLineId: durableMovement.runLineId });
    }
    await db.movements.update(movement.id, { syncStatus: "syncing", syncError: undefined });
    try {
      if (durableMovement.runId && durableMovement.type === "out") {
        const run = {
          id: durableMovement.runId,
          workspace_id: durableMovement.workspaceId,
          rider_id: durableMovement.riderId,
          reference: null,
          created_at: durableMovement.createdAt,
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
          id: durableMovement.id,
          workspace_id: durableMovement.workspaceId,
          item_id: durableMovement.itemId,
          user_id: durableMovement.userId,
          type: durableMovement.type,
          qty: durableMovement.qty,
          rider_id: durableMovement.riderId ?? null,
          run_id: durableMovement.runId ?? null,
          amount_naira: durableMovement.amountNaira ?? null,
          source_movement_id: durableMovement.sourceMovementId ?? null,
          corrects_movement_id: durableMovement.correctsMovementId ?? null,
          cancels_dispatch: durableMovement.cancelsDispatch ?? false,
          reference: durableMovement.reference,
          destination: durableMovement.destination,
          note: durableMovement.note,
          created_at: durableMovement.createdAt,
          device_time: durableMovement.deviceTime,
        };
      const duplicateMovement = await insertOrConfirmDuplicate(
        supabase.from("movements").insert(payload).select("id"),
        async () => {
          const { data, error } = await supabase.from("movements").select("*").eq("id", movement.id).maybeSingle();
          return { data: data ? confirmMovementBusinessFields(data, payload) && data : null, error };
        },
        "Movement",
      );

      if (durableMovement.runId && durableMovement.type === "out") {
        const line = {
          id: durableMovement.runLineId,
          workspace_id: durableMovement.workspaceId,
          run_id: durableMovement.runId,
          movement_id: durableMovement.id,
        };
        await insertOrConfirmDuplicate(
          supabase.from("dispatch_run_lines").insert(line),
          async () => {
            const { data, error } = await supabase.from("dispatch_run_lines").select("*").eq("id", durableMovement.runLineId!).maybeSingle();
            return { data: matchesPayload(data, line) ? data : null, error };
          },
          "Dispatch run line",
        );
      }

      if (!duplicateMovement) {
        await db.transaction("rw", db.movements, db.items, async () => {
          const item = await db.items.get(movement.itemId);
          if (item) await db.items.put({ ...item, onHand: item.onHand + signedQty(movement) });
          await db.movements.update(movement.id, { syncStatus: "synced", syncError: undefined, includedInBase: true });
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
        await db.transaction("rw", db.movements, db.items, async () => {
          const item = await db.items.get(movement.itemId);
          if (item && level) await db.items.put({ ...item, onHand: Number(level.on_hand) });
          await db.movements.update(movement.id, {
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
      const code = postgresErrorCode(error);
      const permanent = ["23505", "23514", "23503", "23502", "22P02"].includes(code);
      if (permanent) permanentFailures += 1;
      await db.movements.update(movement.id, {
        syncStatus: "failed",
        syncError: description,
        ...(permanent ? { includedInBase: true } : {}),
      });
    }
  }

  onFailure(errors.length ? `One or more movements failed to sync: ${errors[0]}` : null);
  return { synced, failed: errors.length, errors, permanentFailures };
}

export async function discardFailedMovements(workspaceId: string, db = inventoryDb) {
  const failed = await db.movements.where("workspaceId").equals(workspaceId)
    .filter((movement) => movement.syncStatus === "failed" && movement.includedInBase)
    .toArray();
  for (const movement of failed) await db.movements.delete(movement.id);
  return failed.length;
}
