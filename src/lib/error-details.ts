export function formatErrorDetails(error: unknown): string {
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    if (error instanceof Error && !["code", "details", "hint"].some((key) => record[key] !== undefined && record[key] !== null && record[key] !== "")) {
      return error.message;
    }
    const fields = ["message", "code", "details", "hint"]
      .filter((key) => record[key] !== undefined && record[key] !== null && record[key] !== "")
      .map((key) => `${key}: ${String(record[key])}`);
    if (fields.length) return fields.join("\n");
    if (error instanceof Error) return error.message;
    try { return JSON.stringify(error); } catch { return "Unknown error"; }
  }
  return String(error);
}
