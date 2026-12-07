import { describe, expect, it } from "vitest";
import { formatErrorDetails } from "./error-details";

describe("formatErrorDetails", () => {
  it("shows structured API error fields instead of [object Object]", () => {
    expect(formatErrorDetails({ message: "permission denied", code: "42501", details: "RLS policy", hint: "Check grants" }))
      .toBe("message: permission denied\ncode: 42501\ndetails: RLS policy\nhint: Check grants");
  });

  it("formats normal errors and primitive values", () => {
    expect(formatErrorDetails(new Error("failed"))).toBe("failed");
    expect(formatErrorDetails("offline")).toBe("offline");
  });
});
