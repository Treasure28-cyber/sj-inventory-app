export function neutralizeSpreadsheetFormula<T>(value: T): T {
  return typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` as T : value;
}

export function neutralizeSpreadsheetRecord<T extends Record<string, unknown>>(record: T): T {
  return Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key, neutralizeSpreadsheetFormula(value)]),
  ) as T;
}
