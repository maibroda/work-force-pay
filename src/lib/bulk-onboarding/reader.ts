/**
 * Bulk onboarding, phase 2: READING a filled-in workbook (docs/plans/bulk-onboarding.md). Pure apart from reading the bytes it is given: no database, no framework.
 *
 * The file is read as a STREAM (one row at a time), so a workbook with 25,000 guards does not have to sit in memory as cells, and the 1.2 million drop-down entries of the
 * template are never loaded. Only the input columns are read, found by their HEADING (the schema's label), so the template's own calculated columns, formulas and formatting
 * can never change what is imported. Every value comes out as trimmed text (a date as YYYY-MM-DD when Excel held it as a date), and the validator checks it from there.
 * Nothing here decides whether a value is right: that is validate.ts. This only says whether the file is a usable onboarding workbook at all.
 */
import { PassThrough, type Readable } from "node:stream";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { schemaHash, SHEET_ORDER, sheetDefs, TEMPLATE_VERSION, type SheetDef, type SheetKey } from "./schema";

/** The biggest file accepted (the existing document limit is also 10 MB; the request limit of the app is about 12 MB). */
export const BULK_MAX_BYTES = 10 * 1024 * 1024;
/** Filled rows on any one sheet. */
export const BULK_MAX_ROWS = 25_000;

export interface ParsedRow {
  /** The row number in the workbook, so a message can say "row 14". */
  row: number;
  /** Field key to the text in the cell ("" when empty). Only the sheet's input columns. */
  values: Record<string, string>;
}

export interface ParsedSheet {
  present: boolean;
  /** Headings the template has that this sheet does not (by label). */
  missingHeadings: string[];
  rows: ParsedRow[];
}

export interface ParsedMeta {
  templateVersion: string;
  schemaHash: string;
  modules: string[];
  generatedAt: string;
}

export interface ParsedWorkbook {
  meta: ParsedMeta | null;
  sheets: Record<SheetKey, ParsedSheet>;
  /** Reasons the file cannot be used at all (not an Excel file, not the onboarding template, too big, an old template). Empty when it can be read further. */
  fatal: string[];
}

/** A cell as text. A date becomes YYYY-MM-DD; a number is written plainly; a formula gives its stored result; an error is kept as it reads so the checker can say what is wrong. */
export function cellText(v: ExcelJS.CellValue | undefined): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  if (typeof v === "number") return Number.isFinite(v) ? String(Number(v.toPrecision(15))) : "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "string") return v.trim();
  if (typeof v === "object") {
    const o = v as unknown as Record<string, unknown>;
    if ("result" in o && o.result !== undefined) return cellText(o.result as ExcelJS.CellValue);
    if ("formula" in o || "sharedFormula" in o) return ""; // a formula the file holds no result for
    if (typeof o.text === "string") return o.text.trim();
    if (Array.isArray(o.richText)) return (o.richText as Array<{ text: string }>).map((t) => t.text).join("").trim();
    if (typeof o.error === "string") return o.error;
  }
  return "";
}

const emptySheet = (): ParsedSheet => ({ present: false, missingHeadings: [], rows: [] });
const emptySheets = (): Record<SheetKey, ParsedSheet> => ({
  CLIENTS: emptySheet(), SITES_QUOTA: emptySheet(), PAY_COMPONENTS: emptySheet(), SALARY_STRUCTURE: emptySheet(), GUARDS: emptySheet(), OPENING_BALANCES: emptySheet(), PERIOD_INPUTS: emptySheet(),
});

const DATA_SHEETS = new Set<string>(sheetDefs().map((d) => d.key));
const looksLikeZip = (b: Uint8Array) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b; // "PK": an .xlsx is a zip

/** The most a workbook may expand to when unpacked (a "zip bomb" guard: a 10 MB file that unpacks to gigabytes is refused). A full 25,000-guard workbook is far below this. */
export const MAX_UNPACKED_BYTES = 400 * 1024 * 1024;

const FIRST = ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/sharedStrings.xml", "xl/styles.xml"];

/**
 * The workbook as a zip stream with the parts the reader needs FIRST (the workbook, its relationships, the shared strings, the styles), then the sheets. exceljs's stream reader
 * is only reliable when the parts arrive in that order (Excel writes them so; exceljs itself writes the workbook part last, and reading such a file stream-wise fails at random).
 * Reading the zip's own directory lets us put them in the right order whoever wrote the file, and the data is still passed on as a stream, never held as cells.
 */
async function inReadingOrder(bytes: Uint8Array, maxUnpacked: number): Promise<Readable> {
  const zip = await JSZip.loadAsync(bytes);
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  const unpacked = names.reduce((t, n) => t + ((zip.files[n] as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0), 0);
  if (unpacked > maxUnpacked) throw new RangeError("unpacked size");
  const rank = (n: string) => (FIRST.includes(n) ? FIRST.indexOf(n) : FIRST.length);
  const ordered = new JSZip();
  for (const n of [...names].sort((a, b) => rank(a) - rank(b))) ordered.file(n, zip.files[n].nodeStream());
  const out = new PassThrough();
  ordered.generateNodeStream({ streamFiles: true, compression: "STORE" }).on("error", (e: Error) => out.destroy(e)).pipe(out);
  return out;
}

/** Reads the workbook. Never throws for a bad file: the reasons come back in `fatal`. */
export async function readOnboardingWorkbook(bytes: Buffer | Uint8Array, opts: { maxUnpackedBytes?: number } = {}): Promise<ParsedWorkbook> {
  const out: ParsedWorkbook = { meta: null, sheets: emptySheets(), fatal: [] };
  if (!bytes.length) return { ...out, fatal: ["The file is empty."] };
  if (bytes.length > BULK_MAX_BYTES) return { ...out, fatal: [`The file is larger than ${BULK_MAX_BYTES / 1024 / 1024} MB. Remove rows that are not needed, or onboard in two files.`] };
  if (!looksLikeZip(bytes)) return { ...out, fatal: ["That file is not an Excel workbook. Save it as an Excel Workbook (.xlsx) and try again."] };

  const defs = new Map<string, SheetDef>(sheetDefs().map((d) => [d.key, d] as [string, SheetDef]));
  const kv = new Map<string, string>();
  const seen = new Set<string>();
  try {
    const reader = new ExcelJS.stream.xlsx.WorkbookReader(await inReadingOrder(bytes, opts.maxUnpackedBytes ?? MAX_UNPACKED_BYTES), { worksheets: "emit", sharedStrings: "cache", hyperlinks: "ignore", styles: "cache", entries: "emit" });
    for await (const ws of reader) {
      const name = String((ws as unknown as { name?: string }).name ?? "");
      const isMeta = name === "META";
      const def = defs.get(name);
      if (!isMeta && !def) {
        // a sheet we do not read (READ_ME, LISTS, the summary): drain it
        for await (const row of ws) void row;
        continue;
      }
      seen.add(name);
      let at: Map<number, string> | null = null; // column number -> field key
      let missing: string[] = [];
      const rows: ParsedRow[] = [];
      for await (const row of ws) {
        const cells = row.values as ExcelJS.CellValue[];
        if (isMeta) {
          const k = cellText(cells[1]);
          if (k) kv.set(k, cellText(cells[2]));
          continue;
        }
        if (!at) {
          // the first row of the sheet is the heading row
          const byLabel = new Map<string, string>((def?.fields ?? []).map((f) => [f.label, f.key] as [string, string]));
          at = new Map();
          for (let c = 1; c < cells.length; c++) {
            const key = byLabel.get(cellText(cells[c]));
            if (key && ![...at.values()].includes(key)) at.set(c, key);
          }
          const found = new Set(at.values());
          missing = (def?.fields ?? []).filter((f) => !found.has(f.key)).map((f) => f.label);
          continue;
        }
        const values: Record<string, string> = {};
        let any = false;
        for (const [c, key] of at) {
          const t = cellText(cells[c]);
          values[key] = t;
          if (t !== "") any = true;
        }
        if (!any) continue;
        if (rows.length >= BULK_MAX_ROWS) {
          out.fatal.push(`The ${name} sheet has more than ${BULK_MAX_ROWS.toLocaleString("en-NG")} filled rows. Split the file.`);
          break;
        }
        rows.push({ row: row.number, values });
      }
      if (def) out.sheets[def.key] = { present: true, missingHeadings: missing, rows };
    }
  } catch (e) {
    if (e instanceof RangeError) return { ...out, fatal: ["That file unpacks to far more data than an onboarding workbook holds, so it was refused."] };
    return { ...out, fatal: ["That file could not be read as an Excel workbook. Save it as an Excel Workbook (.xlsx) and try again."] };
  }

  if (!seen.has("META")) {
    out.fatal.push("This is not a WorkforcePay onboarding workbook (its hidden META sheet is missing). Download the current template and copy your rows into it.");
    return out;
  }
  const modules = (kv.get("modules") ?? "").split(",").map((m) => m.trim()).filter(Boolean);
  out.meta = { templateVersion: kv.get("template_version") ?? "", schemaHash: kv.get("schema_hash") ?? "", modules, generatedAt: kv.get("generated_at") ?? "" };
  if (out.meta.schemaHash !== schemaHash()) {
    out.fatal.push(`This workbook was made from template version ${out.meta.templateVersion || "(unknown)"}, but the current template is ${TEMPLATE_VERSION}. Download the current template, copy your rows into it and upload again.`);
  }
  for (const name of SHEET_ORDER) if (DATA_SHEETS.has(name) && !seen.has(name) && !out.fatal.length) out.fatal.push(`The ${name} sheet is missing. Download the current template.`);
  return out;
}
