export interface ExportColumn {
  key: string;
  header: string;
  width?: number;
}

export type ExportCell = string | number;
export type ExportRow = Record<string, ExportCell>;

export interface ExportGroup {
  name: string;
  rows: ExportRow[];
}
