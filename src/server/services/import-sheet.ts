import { SHEET_MAX_BYTES, xlsxToCsvText } from "@/lib/sheet-import";
import { BusinessError } from "./_base";

/**
 * A filled-in Excel (.xlsx) file, sent from the browser as base64 text, read into the CSV text an importer checks. Reading only: nothing is saved here, and the
 * importer then checks every row exactly as it does for a CSV file. The caller's own permission (the same as the import's) is enforced by the action that calls this.
 * Every problem comes back as a message the person can read.
 */
export async function excelBase64ToCsv(base64: unknown): Promise<string> {
  const text = typeof base64 === "string" ? base64 : "";
  if (!text) throw new BusinessError("The file is empty. Choose an Excel (.xlsx) file.");
  if (text.length > Math.ceil((SHEET_MAX_BYTES * 4) / 3) + 8) throw new BusinessError("The file is larger than 2 MB. Split it into smaller files.");
  const buf = Buffer.from(text, "base64");
  if (!buf.length) throw new BusinessError("The file is empty. Choose an Excel (.xlsx) file.");
  try {
    return await xlsxToCsvText(buf);
  } catch (e) {
    throw new BusinessError(e instanceof Error ? e.message : "The file could not be read. Save it as an Excel Workbook (.xlsx) and try again.");
  }
}
