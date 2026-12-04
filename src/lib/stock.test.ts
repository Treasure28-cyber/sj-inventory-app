import { describe, expect, it } from "vitest";
import { calculateDailyClosing, calculateStock, type StockMovement } from "./stock";

describe("calculateStock", () => {
  it("adds receipts, subtracts dispatches, and applies signed adjustments", () => {
    const movements: StockMovement[] = [
      { type: "in", qty: 100 }, { type: "out", qty: 25 }, { type: "adjust", qty: -3 }, { type: "adjust", qty: 8 },
    ];
    expect(calculateStock(movements)).toBe(80);
  });

  it("returns zero for no movements", () => expect(calculateStock([])).toBe(0));

  it("counts a rider return separately from stock received", () => {
    expect(calculateStock([{ type: "in", qty: 7 }, { type: "out", qty: 2 }, { type: "return", qty: 1 }])).toBe(6);
    expect(calculateStock([{ type: "in", qty: 39 }, { type: "in", qty: 50 }, { type: "out", qty: 50 }])).toBe(39);
  });

  it.each([
    { type: "in", qty: 0 }, { type: "out", qty: -2 }, { type: "adjust", qty: 0 },
    { type: "return", qty: 0 },
  ] as const)("rejects invalid movement $type/$qty", (movement) => {
    expect(() => calculateStock([movement])).toThrow(RangeError);
  });
});

describe("calculateDailyClosing", () => {
  it("calculates chronological opening and closing balances per day", () => {
    const rows = calculateDailyClosing([
      { type: "in", qty: 50, createdAt: "2026-12-02T08:00:00Z" },
      { type: "out", qty: 7, createdAt: "2026-12-02T12:00:00Z" },
      { type: "adjust", qty: -2, createdAt: "2026-12-02T14:00:00Z" },
      { type: "in", qty: 10, createdAt: "2026-12-03T09:00:00Z" },
    ]);
    expect(rows).toEqual([
      { date: "2026-12-02", opening: 0, in: 50, out: 7, returned: 0, adjust: -2, closing: 41 },
      { date: "2026-12-03", opening: 41, in: 10, out: 0, returned: 0, adjust: 0, closing: 51 },
    ]);
  });

  it("rejects movements without a timestamp", () => {
    expect(() => calculateDailyClosing([{ type: "in", qty: 1 }])).toThrow("createdAt");
  });
});
