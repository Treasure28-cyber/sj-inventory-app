import { describe, expect, it } from "vitest";
import { shouldMarkGuideSeen, shouldShowGuide } from "./first-run-guide";

describe("first run guide visibility", () => {
  it("shows for new users, and stays hidden after either persistent marker", () => {
    expect(shouldShowGuide({}, null)).toBe(true);
    expect(shouldShowGuide({ guide_seen: true }, null)).toBe(false);
    expect(shouldShowGuide({}, "1")).toBe(false);
  });

  it("keeps the guide eligible after a temporary priority-content close", () => {
    expect(shouldMarkGuideSeen("priority-content")).toBe(false);
    expect(shouldShowGuide({}, null)).toBe(true);
    expect(shouldMarkGuideSeen("skip")).toBe(true);
    expect(shouldMarkGuideSeen("start")).toBe(true);
    expect(shouldMarkGuideSeen("escape")).toBe(true);
  });
});
