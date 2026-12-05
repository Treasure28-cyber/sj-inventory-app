import { validateUnitLabel } from "./unit-validation";

export const SAVE_COPY = {
  uploadFailed: "Couldn't upload, tap to try again.",
  savedOffline: "Saved on this phone. It will upload when you're back online.",
} as const;

export function validateFirstProduct(input: { name: string; unit: string; reorderLevel: string }) {
  if (!input.name.trim()) return { message: "Add the first product name to continue.", field: "new-client-first-product-name" };
  const unitError = validateUnitLabel(input.unit);
  if (unitError) return { message: unitError, field: "new-client-first-product-unit" };
  const reorderLevel = Number(input.reorderLevel);
  if (!Number.isInteger(reorderLevel) || reorderLevel < 0) {
    return { message: "Enter a whole-number low-stock alert of zero or more.", field: "new-client-first-product-alert" };
  }
  return null;
}

