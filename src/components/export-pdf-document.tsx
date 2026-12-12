import { Document, Image as PdfImage, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { ExportColumn, ExportGroup } from "@/lib/export-types";

const styles = StyleSheet.create({
  page: { paddingTop: 34, paddingBottom: 38, paddingHorizontal: 34, backgroundColor: "#FFFFFF", color: "#0F172A", fontFamily: "Helvetica" },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 5 },
  logo: { width: 32, height: 21, objectFit: "contain" },
  title: { color: "#1E40AF", fontSize: 19, fontWeight: 700 },
  subtitle: { color: "#64748B", fontSize: 9, marginBottom: 20 },
  client: { backgroundColor: "#EFF6FF", color: "#1E40AF", fontSize: 11, fontWeight: 700, paddingVertical: 7, paddingHorizontal: 8, marginTop: 13, marginBottom: 0 },
  table: { borderWidth: 1, borderColor: "#DBEAFE", borderTopWidth: 0 },
  row: { flexDirection: "row", minHeight: 23, borderTopWidth: 1, borderColor: "#DBEAFE", alignItems: "center" },
  headerRow: { backgroundColor: "#2563EB", borderTopWidth: 0 },
  totalRow: { backgroundColor: "#EFF6FF", borderTopWidth: 1, borderColor: "#BFDBFE" },
  cell: { paddingVertical: 5, paddingHorizontal: 5, fontSize: 7.5, color: "#0F172A" },
  headerCell: { color: "#FFFFFF", fontSize: 7.5, fontWeight: 700 },
  totalCell: { color: "#1E40AF", fontWeight: 700 },
  empty: { color: "#64748B", fontSize: 9, paddingVertical: 10 },
  footer: { position: "absolute", bottom: 19, left: 34, right: 34, borderTopWidth: 1, borderColor: "#DBEAFE", paddingTop: 6, color: "#64748B", fontSize: 7 },
});

function totalFor(group: ExportGroup, key: string) {
  return group.rows.reduce((sum, row) => sum + (typeof row[key] === "number" ? row[key] as number : 0), 0);
}

export function ExportPdfDocument({
  title,
  subtitle,
  columns,
  groups,
}: {
  title: string;
  subtitle: string;
  columns: ExportColumn[];
  groups: ExportGroup[];
}) {
  const widths = columns.map((column) => column.width ?? 100 / columns.length);
  return <Document title={title} author="SJ Inventory">
    <Page size="A4" style={styles.page} wrap>
      <View style={styles.titleRow}><PdfImage src="/brand/sj-logo-240.png?v=2" style={styles.logo} /><Text style={styles.title}>{title}</Text></View>
      <Text style={styles.subtitle}>{subtitle}</Text>
      {groups.length ? groups.map((group) => <View key={group.name}>
        <Text style={styles.client}>{group.name}</Text>
        <View style={styles.table}>
          <View style={[styles.row, styles.headerRow]}>{columns.map((column, index) => <Text key={column.key} style={[styles.cell, styles.headerCell, { width: `${widths[index]}%` }]}>{column.header}</Text>)}</View>
          {group.rows.map((row, rowIndex) => <View key={`${group.name}-${rowIndex}`} style={styles.row} wrap={false}>{columns.map((column, index) => <Text key={column.key} style={[styles.cell, { width: `${widths[index]}%` }]}>{row[column.key] ?? ""}</Text>)}</View>)}
          <View style={[styles.row, styles.totalRow]}>{columns.map((column, index) => <Text key={column.key} style={[styles.cell, styles.totalCell, { width: `${widths[index]}%` }]}>{index === 0 ? "Total" : typeof group.rows[0]?.[column.key] === "number" ? totalFor(group, column.key).toLocaleString() : ""}</Text>)}</View>
        </View>
      </View>) : <Text style={styles.empty}>No rows match this report.</Text>}
      <Text style={styles.footer} fixed render={({ pageNumber, totalPages }) => `SJ Inventory  ·  Page ${pageNumber} of ${totalPages}`} />
    </Page>
  </Document>;
}
