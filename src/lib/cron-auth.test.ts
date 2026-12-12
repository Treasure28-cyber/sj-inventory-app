import { describe, expect, it } from "vitest";
import { hasValidCronAuthorization } from "./cron-auth";

describe("cron bearer authorization", () => {
  it("accepts an exact bearer secret", () => {
    expect(hasValidCronAuthorization("Bearer cron-secret", "cron-secret")).toBe(true);
  });

  it("rejects missing and empty secrets", () => {
    expect(hasValidCronAuthorization("Bearer cron-secret", undefined)).toBe(false);
    expect(hasValidCronAuthorization("Bearer cron-secret", "")).toBe(false);
  });

  it("rejects missing, unequal-length, and wrong bearer values", () => {
    expect(hasValidCronAuthorization(null, "cron-secret")).toBe(false);
    expect(hasValidCronAuthorization("Bearer short", "cron-secret")).toBe(false);
    expect(hasValidCronAuthorization("Bearer cron-secreu", "cron-secret")).toBe(false);
  });
});
