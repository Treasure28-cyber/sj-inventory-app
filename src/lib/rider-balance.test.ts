import { describe, expect, it } from "vitest";
import { correctionMatchesSource, totalOutRiderBalance } from "./rider-balance";

describe("outstanding rider quantity", () => {
  it("ignores legacy Out movements without a rider", () => {
    expect(totalOutRiderBalance([{ id: "legacy", type: "out", qty: 60, riderId: null }])).toBe(0);
  });

  it("subtracts only returns and cancellations linked to rider Outs", () => {
    expect(totalOutRiderBalance([
      { id: "out-a", type: "out", qty: 8, riderId: "rider-a" },
      { id: "return-a", type: "return", qty: 2, riderId: "rider-a", sourceMovementId: "out-a" },
      { id: "cancel-a", type: "adjust", qty: 3, riderId: "rider-a", correctsMovementId: "out-a", cancelsDispatch: true },
      { id: "legacy-correction", type: "adjust", qty: 1, note: "Correction of Out. Reason: test\n[correction:out-a]" },
      { id: "unlinked-return", type: "return", qty: 4, riderId: "rider-a" },
    ])).toBe(2);
  });

  it("only marks the exact linked quantity as corrected", () => {
    const source = { type: "out" as const, qty: 3 };
    expect(correctionMatchesSource(source, { type: "adjust", qty: 3 })).toBe(true);
    expect(correctionMatchesSource(source, { type: "adjust", qty: 2 })).toBe(false);
    expect(correctionMatchesSource(source, { type: "adjust", qty: 3, cancelsDispatch: true }, 2)).toBe(false);
    expect(correctionMatchesSource(source, { type: "adjust", qty: 1, cancelsDispatch: true }, 3)).toBe(true);
  });
});
