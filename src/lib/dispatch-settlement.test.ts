import { describe, expect, it } from "vitest";
import { settlementForLine, totalUnsettled } from "./dispatch-settlement";

describe("dispatch settlement balance", () => {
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
});
