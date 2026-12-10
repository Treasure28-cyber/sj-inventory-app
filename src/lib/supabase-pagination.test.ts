import { describe, expect, it } from "vitest";
import { settlementForLine, totalUnsettled } from "./dispatch-settlement";
import { fetchAllPages } from "./supabase-pagination";

describe("paginated Close Day movement loading", () => {
  it("includes old Returns beyond the first 1000 rows and hides the fully returned Out", async () => {
    const outDate = "2026-12-08T12:00:00.000Z";
    const rows = Array.from({ length: 1000 }, (_, index) => ({
      id: `a-${String(index).padStart(4, "0")}`,
      type: "return" as const,
      qty: 1,
      sourceMovementId: "a-different-out",
      createdAt: "2026-12-01T00:00:00.000Z",
    }));
    rows.push(
      { id: "z-return-1", type: "return", qty: 1, sourceMovementId: "target-out", createdAt: "2026-12-01T08:00:00.000Z" },
      { id: "z-return-2", type: "return", qty: 2, sourceMovementId: "target-out", createdAt: "2026-12-01T09:00:00.000Z" },
    );
    rows.sort((a, b) => a.id.localeCompare(b.id));
    const query = {
      range: async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null }),
    };
    const movements = await fetchAllPages(query);
    const out = { id: "target-out", type: "out" as const, qty: 3, createdAt: outDate };
    expect(movements.filter((movement) => movement.sourceMovementId === out.id).every((movement) => movement.createdAt < out.createdAt)).toBe(true);
    const result = settlementForLine(out, "target-line", movements, []);

    expect(movements).toHaveLength(1002);
    expect(movements.filter((movement) => movement.sourceMovementId === out.id).map((movement) => movement.qty)).toEqual([1, 2]);
    expect(result.remaining).toBe(0);
    expect(result.remaining > 0).toBe(false);
  });
});

describe("1000-row pagination boundaries", () => {
  it("requests ordered contiguous pages until the short final page", async () => {
    const rows = Array.from({ length: 2_305 }, (_, index) => ({ id: String(index).padStart(4, "0") }));
    const ranges: Array<[number, number]> = [];
    const result = await fetchAllPages({
      range: async (from, to) => {
        ranges.push([from, to]);
        return { data: rows.slice(from, to + 1), error: null };
      },
    });
    expect(result).toHaveLength(2_305);
    expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it("keeps outstanding totals correct when lines and deliveries cross the page boundary", async () => {
    const movements = Array.from({ length: 1_002 }, (_, index) => ({
      id: `out-${index}`,
      type: "out" as const,
      qty: 1,
      createdAt: "2026-12-08T08:00:00.000Z",
    }));
    const lines = movements.map((movement) => ({ id: `line-${movement.id}`, movementId: movement.id }));
    const deliveries = movements.map((movement) => ({ dispatchLineId: `line-${movement.id}`, qtyDelta: 1 }));
    const pagedMovements = await fetchAllPages({ range: async (from, to) => ({ data: movements.slice(from, to + 1), error: null }) });
    const pagedLines = await fetchAllPages({ range: async (from, to) => ({ data: lines.slice(from, to + 1), error: null }) });
    const pagedDeliveries = await fetchAllPages({ range: async (from, to) => ({ data: deliveries.slice(from, to + 1), error: null }) });
    expect(pagedMovements).toHaveLength(1_002);
    expect(pagedLines).toHaveLength(1_002);
    expect(pagedDeliveries).toHaveLength(1_002);
    expect(totalUnsettled(pagedMovements, pagedLines, pagedDeliveries)).toBe(0);
  });
});
