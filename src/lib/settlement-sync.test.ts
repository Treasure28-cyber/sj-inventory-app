import { beforeEach, describe, expect, it } from "vitest";
import { createSettlementRequest, syncPendingSettlements } from "./settlement-sync";
import { discardFailedSettlements } from "./settlement-sync";
import type { LocalSettlement } from "./inventory-db";

let rows: LocalSettlement[] = [];
const db = {
  settlements: {
    where: () => ({ equals: () => ({
    filter: (predicate: (row: LocalSettlement) => boolean) => ({ sortBy: async () => rows.filter(predicate).sort((a, b) => a.createdAt.localeCompare(b.createdAt)), toArray: async () => rows.filter(predicate) }),
    }) }),
    update: async (id: string, patch: Partial<LocalSettlement>) => { rows = rows.map((row) => row.id === id ? { ...row, ...patch } : row); },
    delete: async (id: string) => { rows = rows.filter((row) => row.id !== id); },
    toArray: async () => rows,
  },
};

describe("settlement upload queue", () => {
  beforeEach(() => { rows = []; });

  it("persists stable ids and retries the identical payload after the server committed but the response was lost", async () => {
    const request = createSettlementRequest({
      workspaceId: "workspace-a", dispatchLineId: "line-a", returnQty: 2, deliveredDelta: 7,
      correctsEventId: null, reason: null,
    }, new Date("2026-12-07T12:00:00.000Z"));
    rows.push(request);
    const server = new Map<string, Record<string, unknown>>();
    const payloads: Record<string, unknown>[] = [];
    let loseResponse = true;
    const client = {
      rpc: async (_name: string, payload: Record<string, unknown>) => {
        payloads.push(structuredClone(payload));
        const key = String(payload.p_delivery_event_id);
        if (!server.has(key)) server.set(key, structuredClone(payload));
        if (loseResponse) { loseResponse = false; return { error: new Error("response lost after commit") }; }
        expect(server.get(key)).toEqual(payload);
        return { error: null };
      },
    };

    expect(await syncPendingSettlements(client as never, "workspace-a", db as never)).toMatchObject({ failed: 1 });
    expect(rows[0].syncStatus).toBe("failed");
    expect(await syncPendingSettlements(client as never, "workspace-a", db as never)).toMatchObject({ synced: 1, failed: 0 });
    expect(payloads).toHaveLength(2);
    expect(payloads[0]).toEqual(payloads[1]);
    expect(payloads[0]).toMatchObject({
      p_return_movement_id: request.returnMovementId,
      p_delivery_event_id: request.deliveryEventId,
      p_device_time: request.deviceTime,
    });
    expect(rows).toHaveLength(0);
  });

  it("stops retrying and can discard a permanently rejected settlement", async () => {
    rows.push(createSettlementRequest({ workspaceId: "workspace-a", dispatchLineId: "line-a", returnQty: 5, deliveredDelta: 0, correctsEventId: null, reason: null }));
    const client = { rpc: async () => ({ error: { code: "23514", message: "Return quantity exceeds what remains (0.000)" } }) };
    expect(await syncPendingSettlements(client as never, "workspace-a", db as never)).toMatchObject({ failed: 1, permanentFailures: 1 });
    expect(await syncPendingSettlements(client as never, "workspace-a", db as never)).toMatchObject({ failed: 0, permanentFailures: 0 });
    expect(await discardFailedSettlements("workspace-a", db as never)).toBe(1);
    expect(rows).toHaveLength(0);
  });

  it("clears a rejected settlement retry when both saved rows already match its ids and fields", async () => {
    const request = createSettlementRequest({ workspaceId: "workspace-a", dispatchLineId: "line-a", returnQty: 2, deliveredDelta: 7, correctsEventId: null, reason: null });
    rows.push(request);
    const saved = {
      dispatch_run_lines: { id: request.dispatchLineId, workspace_id: request.workspaceId, movement_id: "out-a" },
      dispatch_delivery_events: { id: request.deliveryEventId, workspace_id: request.workspaceId, dispatch_line_id: request.dispatchLineId, qty_delta: 7, event_type: "delivery", corrects_event_id: null, reason: null },
      movements: { id: request.returnMovementId, workspace_id: request.workspaceId, type: "return", qty: 2, source_movement_id: "out-a" },
    };
    const client = {
      rpc: async () => ({ error: { code: "23514", message: "already saved" } }),
      from(table: keyof typeof saved) {
        const filters: Record<string, unknown> = {};
        const builder = {
          select: () => builder,
          eq: (key: string, value: unknown) => { filters[key] = value; return builder; },
          maybeSingle: async () => {
            const candidate = saved[table];
            return { data: Object.entries(filters).every(([key, value]) => (candidate as Record<string, unknown>)[key] === value) ? candidate : null, error: null };
          },
        };
        return builder;
      },
    };
    expect(await syncPendingSettlements(client as never, "workspace-a", db as never)).toMatchObject({ synced: 1, failed: 0, permanentFailures: 0 });
    expect(rows).toHaveLength(0);
  });
});
