"use client";

import { useState } from "react";
import { AlertCircle, Download, FileSpreadsheet, FileText, LoaderCircle } from "lucide-react";
import type { ExportColumn, ExportGroup } from "@/lib/export-types";
import { downloadCsv, downloadExcel, downloadPdf } from "@/lib/exporters";

export function ExportButtons({
  title,
  subtitle,
  filename,
  columns,
  groups,
  loadGroups,
  disabled = false,
}: {
  title: string;
  subtitle: string;
  filename: string;
  columns: ExportColumn[];
  groups: ExportGroup[];
  loadGroups?: () => Promise<ExportGroup[]>;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function run(kind: "csv" | "excel" | "pdf") {
    setBusy(kind);
    setError("");
    try {
      const exportGroups = loadGroups ? await loadGroups() : groups;
      if (kind === "csv") await downloadCsv(filename, columns, exportGroups);
      if (kind === "excel") await downloadExcel(filename, columns, exportGroups);
      if (kind === "pdf") await downloadPdf(filename, title, subtitle, columns, exportGroups);
    } catch {
      setError(`Could not create the ${kind.toUpperCase()} file. Try again.`);
    } finally {
      setBusy("");
    }
  }

  const buttonClass = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-border bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-surface disabled:cursor-wait disabled:opacity-60";
  return <div>
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={Boolean(busy) || disabled} onClick={() => void run("csv")} className={buttonClass}>{busy === "csv" ? <LoaderCircle size={15} className="animate-spin" /> : <Download size={15} />} CSV</button>
      <button type="button" disabled={Boolean(busy) || disabled} onClick={() => void run("excel")} className={buttonClass}>{busy === "excel" ? <LoaderCircle size={15} className="animate-spin" /> : <FileSpreadsheet size={15} />} Excel</button>
      <button type="button" disabled={Boolean(busy) || disabled} onClick={() => void run("pdf")} className={buttonClass}>{busy === "pdf" ? <LoaderCircle size={15} className="animate-spin" /> : <FileText size={15} />} PDF</button>
    </div>
    {error && <p role="alert" className="mt-2 flex items-center gap-1.5 text-xs text-error"><AlertCircle size={14} />{error}</p>}
  </div>;
}
