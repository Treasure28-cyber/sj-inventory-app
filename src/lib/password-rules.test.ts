import { describe, expect, it } from "vitest";
import { passwordStrengthHint, validatePasswordChange } from "./password-rules";

describe("password change rules", () => {
  it("requires ten characters, matching confirmation and a different password", () => {
    expect(validatePasswordChange("old-password", "short", "short")).toContain("10 characters");
    expect(validatePasswordChange("old-password", "long-new-password", "different-password")).toContain("do not match");
    expect(validatePasswordChange("long-password", "long-password", "long-password")).toContain("different");
    expect(validatePasswordChange("old-password", "long-new-password", "long-new-password")).toBeNull();
  });
  it("provides a short strength hint", () => {
    expect(passwordStrengthHint("tiny")).toContain("10 characters");
    expect(passwordStrengthHint("long enough password")).toContain("Good length");
  });
});
