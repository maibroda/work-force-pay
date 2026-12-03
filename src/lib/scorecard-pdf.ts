/**
 * The one-page HR scorecard as a PDF (HR analytics A7). No database here.
 *
 * Ten rows: the figure, this month, the previous month, the target and whether it is met. It says whether the month is FROZEN (kept exactly as it was on the day, by whom) or LIVE (worked out now, and
 * may change if records are corrected). It names no person and carries the standing note that the figures are no proof of cause. Naira print as "NGN" because a PDF's standard font has no naira sign.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { pdfSafe } from "./payslip-pdf";
import { figureText, rowStatusText, type ScorecardRow } from "./scorecard";

export interface ScorecardDoc {
  organization: string;
  month: string;
  /** Set for a frozen month: when (an ISO date) and by whom. Null for a live month. */
  frozen: { on: string; by: string } | null;
  rows: ScorecardRow[];
}

export const SCORECARD_NOTE = "Each figure is read from the Analytics page that owns it; its written definition is shown there. The figures describe what happened; they are no proof of what caused it. No person is named.";

const INK = rgb(0.1, 0.12, 0.16);
const MUTED = rgb(0.4, 0.43, 0.48);
const RULE = rgb(0.8, 0.82, 0.85);
const BAD = rgb(0.72, 0.1, 0.1);
const GOOD = rgb(0.1, 0.45, 0.2);
const PAGE = { w: 595.28, h: 841.89 };
const M = 42;

export const basisLine = (d: Pick<ScorecardDoc, "frozen">) => (d.frozen ? `FROZEN on ${d.frozen.on} by ${d.frozen.by}: these figures are kept exactly as they were and do not change.` : "LIVE: worked out now from the records; a later correction can change them. Not frozen.");

/** The plain-text content in reading order, for tests and previews. */
export function scorecardLines(d: ScorecardDoc): string[] {
  return [
    `HR scorecard ${d.month}`,
    d.organization,
    basisLine(d),
    ...d.rows.map((r) => [r.area, r.name, r.restricted ? "Restricted" : figureText(r.unit, r.value), figureText(r.unit, r.previous), figureText(r.unit, r.target), r.restricted ? "Restricted" : rowStatusText(r)].join(" | ")),
    SCORECARD_NOTE,
  ];
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}...` : s);

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of pdfSafe(text).split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= width) line = next;
    else {
      if (line) out.push(line);
      line = word;
    }
  }
  if (line) out.push(line);
  return out.length ? out : [""];
}

export async function scorecardPdf(d: ScorecardDoc): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(pdfSafe(`HR scorecard ${d.month} - ${d.organization}`));
  doc.setAuthor("WorkforcePay");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([PAGE.w, PAGE.h]);
  const W = PAGE.w - 2 * M;
  let y = PAGE.h - M;
  const text = (t: string, x: number, size: number, f: PDFFont = font, color = INK) => page.drawText(pdfSafe(t), { x, y, size, font: f, color });
  const right = (t: string, xRight: number, size: number, f: PDFFont = font, color = INK) => page.drawText(pdfSafe(t), { x: xRight - f.widthOfTextAtSize(pdfSafe(t), size), y, size, font: f, color });
  const rule = () => page.drawLine({ start: { x: M, y: y + 3 }, end: { x: PAGE.w - M, y: y + 3 }, thickness: 0.5, color: RULE });

  y -= 18;
  text(`HR scorecard: ${d.month}`, M, 18, bold);
  y -= 16;
  text(clip(d.organization, 90), M, 10.5, bold, MUTED);
  y -= 16;
  for (const l of wrap(basisLine(d), d.frozen ? bold : font, 9, W)) {
    text(l, M, 9, d.frozen ? bold : font, d.frozen ? INK : MUTED);
    y -= 12;
  }
  y -= 8;

  // columns: figure | this month | previous | target | status
  const xFigure = M;
  const xThis = M + 292;
  const xPrev = M + 372;
  const xTarget = M + 452;
  const xStatus = PAGE.w - M;
  rule();
  y -= 12;
  text("Figure", xFigure, 8, bold, MUTED);
  right("This month", xThis, 8, bold, MUTED);
  right("Previous", xPrev, 8, bold, MUTED);
  right("Target", xTarget, 8, bold, MUTED);
  right("Against target", xStatus, 8, bold, MUTED);
  y -= 6;
  rule();
  let area = "";
  for (const r of d.rows) {
    if (r.area !== area) {
      area = r.area;
      y -= 17;
      text(area.toUpperCase(), xFigure, 7.5, bold, MUTED);
    }
    y -= 17;
    text(clip(r.name, 52), xFigure, 10);
    right(r.restricted ? "Restricted" : figureText(r.unit, r.value), xThis, 10, bold);
    right(figureText(r.unit, r.previous), xPrev, 10, font, MUTED);
    right(figureText(r.unit, r.target), xTarget, 10, font, MUTED);
    const status = r.restricted ? "Restricted" : rowStatusText(r);
    right(status, xStatus, 9.5, status === "Misses target" ? bold : font, status === "Misses target" ? BAD : status === "Meets target" ? GOOD : MUTED);
    if (r.notAvailable && !r.restricted) {
      y -= 10;
      text(clip(r.notAvailable, 100), xFigure + 8, 7.5, font, MUTED);
    }
  }
  y -= 12;
  rule();
  y -= 16;
  for (const l of wrap(SCORECARD_NOTE, font, 8, W)) {
    text(l, M, 8, font, MUTED);
    y -= 11;
  }
  return doc.save();
}
