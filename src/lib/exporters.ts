import { createElement } from "react";
import type { ExportColumn, ExportGroup } from "./export-types";
import { neutralizeSpreadsheetFormula, neutralizeSpreadsheetRecord } from "./spreadsheet-safety";

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function sheetName(name: string, used: Set<string>) {
  const clean = name.replace(/[\\*?:\[\]]/g, " ").replaceAll("/", " ").trim().slice(0, 31) || "Client";
  let candidate = clean;
  let number = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` ${number++}`;
    candidate = `${clean.slice(0, 31 - suffix.length)}${suffix}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

export async function downloadCsv(filename: string, columns: ExportColumn[], groups: ExportGroup[]) {
  const Papa = await import("papaparse");
  const fields = ["Client", ...columns.map((column) => column.header)].map(neutralizeSpreadsheetFormula);
  const rows = groups.flatMap((group) => group.rows.map((row) => {
    const exported: Record<string, string | number> = { Client: group.name };
    for (const column of columns) exported[column.header] = row[column.key] ?? "";
    return neutralizeSpreadsheetRecord(exported) as Record<string, string | number>;
  }));
  const csv = Papa.unparse({ fields, data: rows });
  saveBlob(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }), `${filename}.csv`);
}

export async function downloadExcel(filename: string, columns: ExportColumn[], groups: ExportGroup[]) {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "SJ Inventory";
  workbook.created = new Date();
  const sheets = groups.length ? groups : [{ name: "No data", rows: [] }];
  const usedNames = new Set<string>();

  for (const group of sheets) {
    const worksheet = workbook.addWorksheet(sheetName(group.name, usedNames));
    worksheet.columns = [{ header: neutralizeSpreadsheetFormula("Client"), key: "client", width: Math.min(34, Math.max(16, group.name.length + 2)) }, ...columns.map((column) => ({ header: neutralizeSpreadsheetFormula(column.header), key: column.key, width: column.width ?? 18 }))];
    for (const row of group.rows) worksheet.addRow(neutralizeSpreadsheetRecord({ client: group.name, ...row }));
    worksheet.getRow(1).font = { bold: true, color: { argb: "FF1E40AF" } };
    worksheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF6FF" } };
    worksheet.views = [{ state: "frozen", ySplit: 1 }];
    worksheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length + 1 } };
  }

  const buffer = await workbook.xlsx.writeBuffer();
  saveBlob(new Blob([buffer as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${filename}.xlsx`);
}

export async function downloadPdf(filename: string, title: string, subtitle: string, columns: ExportColumn[], groups: ExportGroup[]) {
  const [{ pdf }, { ExportPdfDocument }] = await Promise.all([
    import("@react-pdf/renderer"),
    import("@/components/export-pdf-document"),
  ]);
  const blob = await pdf(createElement(ExportPdfDocument, { title, subtitle, columns, groups })).toBlob();
  saveBlob(blob, `${filename}.pdf`);
}
