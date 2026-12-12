import { describe, expect, it } from "vitest";
import { neutralizeSpreadsheetFormula, neutralizeSpreadsheetRecord } from "./spreadsheet-safety";

const formulaPrefixes = ["=", "+", "-", "@", "\t", "\r"];

describe("CSV export cell safety", () => {
  it("prefixes formula-leading text and leaves numbers unchanged", () => {
    const row = Object.fromEntries(formulaPrefixes.map((prefix, index) => [`cell${index}`, `${prefix}1+2`])) as Record<string, unknown>;
    row.amount = -10;
    const safeRow = neutralizeSpreadsheetRecord(row);

    expect(formulaPrefixes.map((_, index) => safeRow[`cell${index}`])).toEqual(formulaPrefixes.map((prefix) => `'${prefix}1+2`));
    expect(safeRow.amount).toBe(-10);
    expect(neutralizeSpreadsheetFormula("ordinary text")).toBe("ordinary text");
  });
});

describe("Excel export cell safety", () => {
  it("protects every text value, including client labels, without changing numeric cell types", () => {
    const safeRow = neutralizeSpreadsheetRecord({ client: "=Client", note: "\t=1+1", qty: 4, adjustment: -2 });

    expect(safeRow).toEqual({ client: "'=Client", note: "'\t=1+1", qty: 4, adjustment: -2 });
    expect(typeof safeRow.qty).toBe("number");
    expect(typeof safeRow.adjustment).toBe("number");
  });
});

describe("nightly CSV export cell safety", () => {
  it("protects formula-leading movement text while preserving numeric fields", () => {
    const safeMovement = neutralizeSpreadsheetRecord({
      reference: "+cmd|...",
      destination: "@SUM(A1:A2)",
      note: "\r=1+1",
      qty: 12,
    });

    expect(safeMovement).toEqual({
      reference: "'+cmd|...",
      destination: "'@SUM(A1:A2)",
      note: "'\r=1+1",
      qty: 12,
    });
    expect(typeof safeMovement.qty).toBe("number");
  });
});
