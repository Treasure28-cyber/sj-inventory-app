import { describe, expect, it } from "vitest";
import { InvalidSessionError, isAuthenticationError } from "./auth-session";

describe("isAuthenticationError", () => {
  it("recognizes authorization and invalid JWT/session errors", () => {
    expect(isAuthenticationError({ code: "42501", message: "permission denied for view" })).toBe(true);
    expect(isAuthenticationError({ code: "PGRST301", message: "JWT expired" })).toBe(true);
    expect(isAuthenticationError({ status: 401, message: "Unauthorized" })).toBe(true);
    expect(isAuthenticationError(new InvalidSessionError())).toBe(true);
    expect(isAuthenticationError({ code: "23514", message: "Constraint failed" })).toBe(false);
  });
});
