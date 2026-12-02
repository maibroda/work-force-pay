/**
 * Legal governance, PIECE G6: any report in the report registry as an Excel workbook (the same columns, rows and totals as the screen and the CSV). Pure: no database. The worksheet is named after the report, in a name Excel accepts.
 */
import ExcelJS from "exceljs";

export interface XlsxColumn {
  key: string;
  label: string;
  money?: boolean;
  num?: boolean;
}

export interface XlsxReport {
  title: string;
  columns: XlsxColumn[];
  rows: Array<Record<string, unknown>>;
  totals?: Record<string, number>;
}

/** An Excel worksheet name: at most 31 characters and none of : \ / ? * [ ]. */
export const sheetName = (title: string, fallback = "Report") => {
  const clean = title.replace(/[:\\/?*[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 31).trim();
  return clean || fallback;
};

export async function reportWorkbook(r: XlsxReport): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "WorkforcePay";
  const ws = wb.addWorksheet(sheetName(r.title));
  ws.addRow(r.columns.map((c) => c.label));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.columns.forEach((col, i) => {
    col.width = Math.min(48, Math.max(12, r.columns[i].label.length + 4));
    if (r.columns[i].money) col.numFmt = "#,##0.00";
  });
  for (const row of r.rows) {
    ws.addRow(
      r.columns.map((c) => {
        const v = row[c.key];
        if (v === null || v === undefined) return "";
        if (c.money || c.num) return typeof v === "number" ? v : Number(v);
        if (v instanceof Date) return v.toISOString().slice(0, 10);
        return typeof v === "number" || typeof v === "boolean" ? v : String(v);
      }),
    );
  }
  if (r.totals && r.columns.some((c) => c.key in r.totals!)) {
    const t = ws.addRow(r.columns.map((c, i) => (i === 0 ? "Total" : c.key in r.totals! ? r.totals![c.key] : "")));
    t.font = { bold: true };
  }
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}
