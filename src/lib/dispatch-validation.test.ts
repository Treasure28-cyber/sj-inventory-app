import { describe, expect, it } from "vitest";
import { returnMatchesSourceRider } from "./dispatch-validation";

describe("return rider validation", () => {
  it("allows a return for the rider on the source Out", () => {
    expect(returnMatchesSourceRider("rider-a", "rider-a")).toBe(true);
  });

  it("rejects a return for a different or missing source rider", () => {
    expect(returnMatchesSourceRider("rider-a", "rider-b")).toBe(false);
    expect(returnMatchesSourceRider(null, "rider-a")).toBe(false);
  });
});
