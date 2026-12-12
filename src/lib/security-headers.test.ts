import { describe, expect, it } from "vitest";
import { SECURITY_HEADERS } from "./security-headers";

describe("configured security headers", () => {
  it("sets the requested headers without adding HSTS or CSP", () => {
    expect(SECURITY_HEADERS).toEqual([
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "X-Frame-Options", value: "DENY" },
    ]);
    expect(SECURITY_HEADERS.some(({ key }) => ["Strict-Transport-Security", "Content-Security-Policy"].includes(key))).toBe(false);
  });
});
