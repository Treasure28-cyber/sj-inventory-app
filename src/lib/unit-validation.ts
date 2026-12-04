export const UNIT_LABEL_MAX_LENGTH = 40;
export const UNIT_LABEL_ERROR = "Unit should be a word like pieces or bags, not a number.";

export function validateUnitLabel(value: string): string | null {
  const label = value.trim();
  if (!label || /\d/.test(label)) return UNIT_LABEL_ERROR;
  if (label.length > UNIT_LABEL_MAX_LENGTH) return "Use a short unit label (40 characters or fewer).";
  return null;
}
