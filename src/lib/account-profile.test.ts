import { describe, expect, it } from "vitest";
import { displayNameFromMetadata, initialsFromName, shouldNudgePassword } from "./account-profile";

describe("account profile display helpers", () => {
  it("uses full name or email prefix and builds initials", () => {
    expect(displayNameFromMetadata({ full_name: "  Ada Lovelace " }, "ada@example.com")).toBe("Ada Lovelace");
    expect(displayNameFromMetadata({}, "ada@example.com")).toBe("ada");
    expect(initialsFromName("Ada Lovelace Byron")).toBe("AL");
    expect(initialsFromName("ada")).toBe("A");
  });
  it("nudges only accounts without password_changed_at", () => {
    expect(shouldNudgePassword({})).toBe(true);
    expect(shouldNudgePassword({ password_changed_at: "2026-12-13T00:00:00Z" })).toBe(false);
  });
});
