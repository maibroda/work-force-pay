import type { ActionResult } from "@/lib/action-result";
import { isExcelFile, SHEET_MAX_BYTES } from "@/lib/sheet-file";

/** The bytes of a file as base64 text, for sending to a server action. */
export async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/**
 * What an import file says, as the CSV text the importer checks. A CSV file is read here; an Excel (.xlsx) file is sent to the server to be read (with the
 * same permission as the import), which gives back the same kind of text. Either way the importer then checks every row, and nothing is saved by reading.
 */
export async function readImportFile(
  file: File,
  readExcel: (base64: string) => Promise<ActionResult>,
  decodeCsv: (bytes: Uint8Array) => string = (b) => new TextDecoder().decode(b),
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  if (!isExcelFile(file.name)) return { ok: true, text: decodeCsv(new Uint8Array(await file.arrayBuffer())) };
  if (file.size > SHEET_MAX_BYTES) return { ok: false, error: "The file is larger than 2 MB. Split it into smaller files." };
  const res = await readExcel(await fileToBase64(file));
  if (!res.ok) return { ok: false, error: res.error ?? "The Excel file could not be read." };
  return { ok: true, text: String((res.data as { csv?: string } | undefined)?.csv ?? "") };
}
