import ExcelJS from "exceljs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadCsv, downloadExcel } from "./exporters";

let downloadedBlob: Blob | undefined;
let anchor: { href: string; download: string; click: ReturnType<typeof vi.fn> };

function mockDownload() {
  downloadedBlob = undefined;
  anchor = { href: "", download: "", click: vi.fn() };
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    downloadedBlob = blob as Blob;
    return "blob:test";
  });
  vi.stubGlobal("document", { createElement: vi.fn(() => anchor) });
  vi.stubGlobal("window", { setTimeout: vi.fn() });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("CSV exporter", () => {
  it("neutralizes formula-leading text while keeping numeric values intact", async () => {
    mockDownload();
    await downloadCsv("report", [{ key: "note", header: "Note" }, { key: "qty", header: "Qty" }], [
      { name: "=Client", rows: [{ note: "@SUM(A1:A2)", qty: -3 }] },
    ]);

    const csv = await downloadedBlob?.text();
    expect(csv).toContain("'=Client");
    expect(csv).toContain("'@SUM(A1:A2)");
    expect(csv).toContain(",-3");
    expect(anchor.download).toBe("report.csv");
    expect(anchor.click).toHaveBeenCalledOnce();
  });
});

describe("Excel exporter", () => {
  it("neutralizes text cells but retains numeric cells as numbers", async () => {
    mockDownload();
    await downloadExcel("report", [{ key: "note", header: "Note" }, { key: "qty", header: "Qty" }], [
      { name: "+Client", rows: [{ note: "\t=1+1", qty: -3 }] },
    ]);

    expect(downloadedBlob).toBeDefined();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await downloadedBlob!.arrayBuffer());
    const row = workbook.worksheets[0].getRow(2);
    expect(row.getCell(1).value).toBe("'+Client");
    expect(row.getCell(2).value).toBe("'\t=1+1");
    expect(row.getCell(3).value).toBe(-3);
    expect(typeof row.getCell(3).value).toBe("number");
    expect(anchor.download).toBe("report.xlsx");
    expect(anchor.click).toHaveBeenCalledOnce();
  });
});
