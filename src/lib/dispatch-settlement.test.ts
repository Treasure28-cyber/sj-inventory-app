import { describe, expect, it } from "vitest";
import { settlementForLine, totalUnsettled } from "./dispatch-settlement";
import { settlementForLine as settlementFromSharedBalance } from "./dispatch-line-balance";

describe("dispatch settlement balance", () => {
  it("hides the supplied fully returned line when the close event has zero quantity", () => {
    const out = { id: "5b96af40-d16d-4dfe-b7e2-c619a31c236c", type: "out" as const, qty: 2 };
    const movements = [out, {
      id: "ec30e788-a4c0-4e1d-9c21-aa301d842dd7", type: "return" as const, qty: 2,
      sourceMovementId: out.id,
    }];
    const result = settlementFromSharedBalance(out, movements, [{ qtyDelta: 0 }]);
    expect(result.remaining).toBe(0);
    expect([out].filter((row) => settlementFromSharedBalance(row, movements, [{ qtyDelta: 0 }]).remaining > 0)).toEqual([]);
  });
  it("subtracts returns, delivered, and cancelled quantities from each Out", () => {
    const movements = [
      { id: "out", type: "out" as const, qty: 10 },
      { id: "return", type: "return" as const, qty: 2, sourceMovementId: "out" },
      { id: "cancel", type: "adjust" as const, qty: 1, correctsMovementId: "out" },
    ];
    const result = settlementForLine({ ...movements[0], type: "out" }, "line", movements, [{ dispatchLineId: "line", qtyDelta: 3 }]);
    expect(result).toEqual({ returned: 2, cancelled: 1, delivered: 3, remaining: 4, settled: false });
    expect(totalUnsettled(movements, [{ id: "line", movementId: "out" }], [{ dispatchLineId: "line", qtyDelta: 10 }])).toBe(0);
  });

  it("settles both TEST dispatch lines from returns linked to each source Out", () => {
    const movements = [
      { id: "test-out-1", type: "out" as const, qty: 3 },
      { id: "test-return-1", type: "return" as const, qty: 3, sourceMovementId: "test-out-1" },
      { id: "test-out-2", type: "out" as const, qty: 3 },
      { id: "test-return-2a", type: "return" as const, qty: 1, sourceMovementId: "test-out-2" },
      { id: "test-return-2b", type: "return" as const, qty: 2, sourceMovementId: "test-out-2" },
    ];
    const lines = [
      { id: "test-line-1", movementId: "test-out-1" },
      { id: "test-line-2", movementId: "test-out-2" },
    ];
    const deliveries: Array<{ dispatchLineId: string; qtyDelta: number }> = [];
    const byId = new Map(movements.map((movement) => [movement.id, movement]));
    const balances = lines.map((line) => settlementForLine(byId.get(line.movementId)!, line.id, movements, deliveries));

    expect(balances.map((result) => result.remaining)).toEqual([0, 0]);
    expect(balances.every((result) => result.settled)).toBe(true);
    expect(lines.filter((_, index) => balances[index].remaining > 0)).toEqual([]);
    expect(totalUnsettled(movements, lines, deliveries)).toBe(0);
  });
});
