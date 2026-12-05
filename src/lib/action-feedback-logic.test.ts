import { describe, expect, it } from "vitest";
import { SAVE_COPY, validateFirstProduct } from "./action-feedback-logic";

describe("new client first product validation", () => {
  it("requires a product name and targets its field", () => {
    expect(validateFirstProduct({ name: "  ", unit: "pieces", reorderLevel: "5" })).toEqual({
      message: "Add the first product name to continue.",
      field: "new-client-first-product-name",
    });
  });

  it("uses unit validation and targets the unit field", () => {
    expect(validateFirstProduct({ name: "Tea", unit: "65 pieces", reorderLevel: "5" })).toEqual({
      message: "Unit should be a word like pieces or bags, not a number.",
      field: "new-client-first-product-unit",
    });
  });

  it.each(["-1", "1.5", "abc"]) ("rejects invalid alert quantity %s", (reorderLevel) => {
    expect(validateFirstProduct({ name: "Tea", unit: "pieces", reorderLevel })).toEqual({
      message: "Enter a whole-number low-stock alert of zero or more.",
      field: "new-client-first-product-alert",
    });
  });

  it("accepts a valid first product", () => {
    expect(validateFirstProduct({ name: " Tea ", unit: "pieces", reorderLevel: "0" })).toBeNull();
  });
});

describe("plain save feedback copy", () => {
  it("uses the chosen upload and offline wording", () => {
    expect(SAVE_COPY.uploadFailed).toBe("Couldn't upload, tap to try again.");
    expect(SAVE_COPY.savedOffline).toBe("Saved on this phone. It will upload when you're back online.");
  });
});
