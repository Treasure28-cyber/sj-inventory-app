import { beforeEach, describe, expect, it } from "vitest";
import type { LocalMovement } from "./inventory-db";
import { syncPendingMovements } from "./movement-sync";

const db = {
  movement: null as LocalMovement | null,
  item: { id: "item-a", onHand: 20 } as { id: string; onHand: number } | null,
};
const localDb = {
    movements: {
      where: () => ({ equals: () => ({ filter: () => ({ sortBy: async () => db.movement ? [db.movement] : [] }) }) }),
      update: async (id: string, changes: Partial<LocalMovement>) => { if (db.movement?.id === id) db.movement = { ...db.movement, ...changes }; },
    },
    items: { get: async () => db.item, put: async (item: typeof db.item) => { db.item = item; } },
    transaction: async (_mode: string, ...args: unknown[]) => (args.at(-1) as () => Promise<void>)(),
};

function queryClient(server: Map<string, Map<string, Record<string, unknown>>>, submitted: Record<string, unknown>[], loseFirstMovementResponse: { value: boolean }) {
  return {
    from(table: string) {
      let operation: "insert" | "select" = "select";
      let payload: Record<string, unknown> = {};
      const filters: Record<string, unknown> = {};
      const builder = {
        insert(value: Record<string, unknown>) { operation = "insert"; payload = value; return builder; },
        select() { if (operation !== "insert") operation = "select"; return builder; },
        eq(key: string, value: unknown) { filters[key] = value; return builder; },
        then(resolve: (value: unknown) => void, reject: (reason: unknown) => void) {
          if (operation === "insert") {
            submitted.push(structuredClone(payload));
            const rows = server.get(table) ?? new Map<string, Record<string, unknown>>();
            server.set(table, rows);
            const key = String(payload.id ?? payload.movement_id);
            if (rows.has(key)) { resolve({ error: { code: "23505", message: "duplicate" } }); return; }
            rows.set(key, structuredClone(payload));
            if (table === "movements" && loseFirstMovementResponse.value) {
              loseFirstMovementResponse.value = false;
              reject(new Error("response lost after commit"));
              return;
            }
            resolve({ error: null });
            return;
          }
          const row = [...(server.get(table)?.values() ?? [])].find((candidate) => Object.entries(filters).every(([key, value]) => candidate[key] === value));
          resolve({ data: row ?? null, error: null });
        },
        maybeSingle() { return new Promise((resolve, reject) => builder.then(resolve, reject)); },
      };
      return builder;
    },
  };
}

describe("movement sync retries", () => {
  beforeEach(() => {
    db.movement = {
      id: "movement-a", workspaceId: "workspace-a", itemId: "item-a", userId: "user-a", type: "out", qty: 9,
      riderId: "rider-a", runId: "run-a", runLineId: "line-a", amountNaira: 1250, sourceMovementId: null,
      reference: "WB-1", destination: "Asaba", note: null, createdAt: "2026-12-07T12:00:00.000Z",
      deviceTime: "2026-12-07T11:59:00.000Z", syncStatus: "pending", includedInBase: false,
    };
    db.item = { id: "item-a", onHand: 20 };
  });

  it("retries the identical persisted dispatch after the server committed but the response was lost", async () => {
    const server = new Map<string, Map<string, Record<string, unknown>>>();
    const submitted: Record<string, unknown>[] = [];
    const lost = { value: true };
    const client = queryClient(server, submitted, lost);
    const identity = { workspaceId: "workspace-a", userId: "user-a" };

    expect((await syncPendingMovements(client as never, identity, () => {}, localDb as never)).failed).toBe(1);
    // Model server-side timestamp normalization/change; business fields are unchanged.
    const saved = server.get("movements")!.get("movement-a")!;
    saved.created_at = "2026-12-07T12:00:02.000Z";
    saved.device_time = "2026-12-07T12:00:02.000Z";
    db.movement = { ...db.movement!, syncStatus: "pending" };

    const retry = await syncPendingMovements(client as never, identity, () => {}, localDb as never);
    expect(retry).toMatchObject({ synced: 1, failed: 0 });
    const movementPayloads = submitted.filter((payload) => payload.id === "movement-a");
    expect(movementPayloads).toHaveLength(2);
    expect(movementPayloads[0]).toEqual(movementPayloads[1]);
    expect(db.movement?.syncStatus).toBe("synced");
  });

  it("lists the exact business fields that differ on a conflicting duplicate", async () => {
    const server = new Map<string, Map<string, Record<string, unknown>>>([["movements", new Map([["movement-a", {
      id: "movement-a", type: "out", item_id: "item-a", qty: 8, rider_id: "rider-a", run_id: "run-a",
      source_movement_id: null, destination: "Asaba", amount_naira: 1250,
    }]])]]);
    const client = queryClient(server, [], { value: false });
    const result = await syncPendingMovements(client as never, { workspaceId: "workspace-a", userId: "user-a" }, () => {}, localDb as never);
    expect(result.errors[0]).toContain("qty: server 8, phone 9");
    expect(db.movement?.syncStatus).toBe("failed");
  });

  it("marks a permanently rejected queued entry so it is not retried and can be discarded", async () => {
    const client = {
      from() {
        return { insert: () => ({ then: (resolve: (value: unknown) => void) => resolve({ error: { code: "23514", message: "Return exceeds remaining quantity" } }) }) };
      },
    };
    const result = await syncPendingMovements(client as never, { workspaceId: "workspace-a", userId: "user-a" }, () => {}, localDb as never);
    expect(result).toMatchObject({ failed: 1, permanentFailures: 1 });
    expect(db.movement).toMatchObject({ syncStatus: "failed", includedInBase: true });
  });

  it("recognizes a database error code wrapped in a cause", async () => {
    const client = {
      from() {
        return { insert: () => ({ then: (_resolve: (value: unknown) => void, reject: (reason: unknown) => void) => reject(new Error("upload failed", { cause: { code: "23514", message: "Return exceeds remaining quantity" } })) }) };
      },
    };
    const result = await syncPendingMovements(client as never, { workspaceId: "workspace-a", userId: "user-a" }, () => {}, localDb as never);
    expect(result.permanentFailures).toBe(1);
    expect(db.movement?.includedInBase).toBe(true);
  });
});
