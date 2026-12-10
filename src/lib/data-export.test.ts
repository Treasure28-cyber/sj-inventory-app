import { describe, expect, it } from "vitest";
import { exportColumns, exportTables } from "./data-export-schema";

describe("business data export query schema", () => {
  it("selects known columns for every exported business table", () => {
    expect(exportTables).toEqual(["workspaces", "members", "clients", "items", "movements", "riders", "dispatch_runs", "dispatch_run_lines"]);
    expect(exportColumns.members.split(",")).toEqual(["workspace_id", "user_id", "role", "created_at"]);
    expect(exportColumns.members.split(",")).not.toContain("id");
    for (const table of exportTables) expect(exportColumns[table].length).toBeGreaterThan(0);
  });
});
