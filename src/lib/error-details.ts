export function formatErrorDetails(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    const fields = ["message", "code", "details", "hint"]
      .filter((key) => record[key] !== undefined && record[key] !== null && record[key] !== "")
      .map((key) => `${key}: ${String(record[key])}`);
    if (fields.length) return fields.join("\n");
    try { return JSON.stringify(error); } catch { return "Unknown error"; }
  }
  return String(error);
}
