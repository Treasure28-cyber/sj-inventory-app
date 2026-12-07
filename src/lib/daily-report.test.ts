import { describe, expect, it } from "vitest";
import { buildDailyReportRows, type DailyReportProduct } from "./daily-report";

const product: DailyReportProduct = {
  workspaceId: "w1", clientId: "c1", clientName: "Client", itemId: "i1", itemName: "Tea", unit: "pieces",
};

describe("buildDailyReportRows", () => {
  it("includes quiet-day products and carries opening stock through as closing", () => {
    const rows = buildDailyReportRows([product], [{ itemId: "i1", type: "in", qty: 12, createdAt: "2026-12-01T15:30:00Z" }], "2026-12-07");
    expect(rows).toEqual([{ ...product, date: "2026-12-07", opening: 12, in: 0, out: 0, returned: 0, delivered: 0, adjusted: 0, closing: 12 }]);
  });

  it("omits a product with no stock or movement through the selected day", () => {
    expect(buildDailyReportRows([product], [], "2026-12-07")).toEqual([]);
  });

  it("reconciles the selected date with signed adjustments and returns", () => {
    const rows = buildDailyReportRows([product], [
      { itemId: "i1", type: "in", qty: 10, createdAt: "2026-12-06T12:00:00Z" },
      { itemId: "i1", type: "out", qty: 4, createdAt: "2026-12-07T08:00:00Z" },
      { itemId: "i1", type: "return", qty: 1, createdAt: "2026-12-07T10:00:00Z" },
      { itemId: "i1", type: "adjust", qty: -2, createdAt: "2026-12-07T11:00:00Z" },
    ], "2026-12-07");
    expect(rows[0]).toMatchObject({ opening: 10, in: 0, out: 4, returned: 1, adjusted: -2, closing: 5 });
  });

  it("shows delivered for information without changing stock reconciliation", () => {
    const rows = buildDailyReportRows([product], [
      { itemId: "i1", type: "in", qty: 10, createdAt: "2026-12-06T12:00:00Z" },
      { itemId: "i1", type: "out", qty: 6, createdAt: "2026-12-07T08:00:00Z" },
    ], "2026-12-07", [{ itemId: "i1", qtyDelta: 6, createdAt: "2026-12-07T09:00:00Z" }]);
    expect(rows[0]).toMatchObject({ opening: 10, out: 6, delivered: 6, closing: 4 });
  });
});
