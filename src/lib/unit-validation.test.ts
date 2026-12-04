import { describe, expect, it } from "vitest";
import { validateUnitLabel } from "./unit-validation";

describe("validateUnitLabel", () => {
  it.each(["pieces", "bags", "cartons", "  units  "])("accepts a text label: %s", (unit) => {
    expect(validateUnitLabel(unit)).toBeNull();
  });

  it.each(["", "   ", "65 pieces", "50kg bag"])("rejects a blank or digit-containing label: %s", (unit) => {
    expect(validateUnitLabel(unit)).toBe("Unit should be a word like pieces or bags, not a number.");
  });

  it("rejects labels longer than 40 characters", () => {
    expect(validateUnitLabel("a".repeat(41))).toBe("Use a short unit label (40 characters or fewer).");
  });
});
