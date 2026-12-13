/**
 * The owner's payroll controls report as a PDF and an Excel workbook (the founder's decision of 2026-12-11).
 *
 * Nothing here reads the database or decides who may download: the route does that, with the same permission as the page, and hands over the report that
 * `controlsReport` built (so there is ONE set of report rules, not a second one for downloads). This file only lays that report out.
 *
 * What is never put in a download: bank, tax and pension identifiers, national numbers, e-mail addresses. The report does not carry them and the layout reads named fields only.
 *
 * Every download carries a reference: a SHA-256 of the report's content (not of its layout or the time it was made). The route writes the same reference in the audit record,
 * so a copy can be matched to the record of who downloaded it and a changed copy is recognised. The workbook's sheets are also locked against editing with a password nobody keeps.
 * That deters changing a figure; it is not encryption, and copying the data into a new workbook is still possible, so the reference is the real check.
 */
import { createHash, randomBytes } from "node:crypto";
import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { koboToString } from "@/lib/money-exact";
import { pdfSafe } from "@/lib/payslip-pdf";
import type { controlsReport } from "./payroll-controls-report";

export type ControlsReport = Awaited<ReturnType<typeof controlsReport>>;
export type ExportMeta = { generatedBy: string; generatedByRole: string; generatedAt: Date };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const p2 = (n: number) => String(n).padStart(2, "0");
/** West Africa Time is UTC+1 all year: a moment is shown as it reads on a clock in Lagos. */
const wat = (d: Date) => new Date(d.getTime() + 3_600_000);
export const fmtDay = (d: Date | string | null | undefined): string => {
  if (!d) return "";
  const x = typeof d === "string" ? new Date(`${d.slice(0, 10)}T00:00:00Z`) : d;
  return `${p2(x.getUTCDate())} ${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()}`;
};
export const fmtMoment = (d: Date | null | undefined): string => {
  if (!d) return "";
  const x = wat(d);
  return `${p2(x.getUTCDate())} ${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()} ${p2(x.getUTCHours())}:${p2(x.getUTCMinutes())}`;
};
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const words = (s: string) => (s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ") : "");

type Cell = string | number | Date | null;
type Table = { columns: Array<{ label: string; kind?: "text" | "moment" | "day" | "money" | "count"; width?: number }>; rows: Cell[][] };

/** The report laid out for a download: plain values only, ready for either format. */
export function buildExportContent(r: ControlsReport, meta: ExportMeta) {
  const period = { days: r.days, label: `Last ${r.days} days`, from: isoDay(r.since), to: isoDay(r.generatedAt) };
  const level = { RED: "Act now", AMBER: "Look at", INFO: "For information" } as const;

  const summary: Array<[string, string | number]> = [
    ["Tenant Owner", r.owner.current ? `${r.owner.current.name} (since ${fmtDay(r.owner.current.since)})${r.owner.status === "NEEDS_REASSIGNING" ? ", needs reassigning" : ""}` : "None designated"],
    ["Payroll review", r.staff.reviewRequired ? "Required" : "Not required"],
    ["People counted as payroll users", r.staff.count],
    ["Small company (two or fewer)", r.staff.smallCompany ? "Yes" : "No"],
    ["Sole-operator approvals in the period", r.exceptions.items.length],
    ["Payrolls approved on the two-person route (compensating control, not independent review)", r.twoPerson.count],
    ["Independent reviews waiting or overdue", r.exceptions.outstanding],
    ["Independent reviews overdue", r.exceptions.overdue],
    ["Independent reviews with concerns recorded", r.exceptions.withConcerns],
    ["Waiver follow-ups open", r.waivers.followUpsOpen],
    ["Waiver follow-ups overdue", r.waivers.followUpsOverdue],
    ["Critical findings open", r.findings.open],
    ["Critical findings raised in the period", r.findings.raisedInWindow],
    ["Critical findings resolved in the period", r.findings.resolvedInWindow],
    ["Posted payrolls reconciled", r.posted.reconciled],
    ["Posted payrolls waived, not reconciled", r.posted.waived],
    ["Posted payrolls archived", r.posted.archived],
    ["Posted payrolls neither reconciled nor waived", r.posted.unsettled],
  ];
  const attention = r.attention.map((a) => ({ level: level[a.level], text: a.text }));

  const people: Table = {
    columns: [
      { label: "Name", width: 26 }, { label: "Role", width: 18 }, { label: "Kind", width: 11 }, { label: "Counted as a payroll user", width: 13 }, { label: "Why not counted", width: 40 },
      { label: "Responsibilities", width: 44 }, { label: "Payrolls calculated", kind: "count" }, { label: "Payrolls reviewed", kind: "count" }, { label: "Payrolls approved", kind: "count" }, { label: "Payrolls reconciled", kind: "count" },
    ],
    rows: r.staff.people.map((p) => [p.name, words(p.role), p.role === "SUPER_ADMIN" ? "Platform" : p.external ? "External" : "Internal", p.counted ? "Yes" : "No", p.reason ?? "", p.responsibilities.join("; "), p.calculated, p.reviewed, p.approved, p.tiedOut]),
  };

  const staffChanges: Table = {
    columns: [{ label: "When (WAT)", kind: "moment", width: 20 }, { label: "By", width: 26 }, { label: "What happened", width: 30 }, { label: "People before", kind: "count" }, { label: "People after", kind: "count" }, { label: "Effect", width: 36 }],
    rows: r.staffChanges.map((c) => [c.when, c.by, c.cause || "", c.before.count, c.after.count, c.before.eligible !== c.after.eligible ? (c.after.eligible ? "Became a small company" : "Stopped being a small company") : ""]),
  };

  const payrolls: Table = {
    columns: [
      { label: "Payroll", width: 20 }, { label: "Run id", width: 28 }, { label: "Status", width: 14 },
      { label: "Calculated by", width: 24 }, { label: "Calculated at (WAT)", kind: "moment", width: 20 }, { label: "Reviewed by", width: 24 }, { label: "Reviewed at (WAT)", kind: "moment", width: 20 },
      { label: "Approved by", width: 24 }, { label: "Approved at (WAT)", kind: "moment", width: 20 }, { label: "Reconciled by", width: 24 }, { label: "Reconciled at (WAT)", kind: "moment", width: 20 },
      { label: "Archived at (WAT)", kind: "moment", width: 20 }, { label: "Reviewed by the preparer", width: 14 }, { label: "Sole-operator approval", width: 14 },
    ],
    rows: r.payrolls.map((p) => [p.label, p.runId, words(p.status), p.calculatedBy ?? "", p.calculatedAt, p.reviewedBy ?? "", p.reviewedAt, p.approvedBy ?? "", p.approvedAt, p.reconciledBy ?? "", p.reconciledAt, p.archivedAt, p.selfReviewed ? "Yes" : "No", p.selfApprovedException ? "Yes" : "No"]),
  };

  const reviewText = (s: string | null) => (s === "COMPLETED" ? "Review done" : s === "OVERDUE" ? "Review overdue" : s === "OUTSTANDING" ? "Review waiting" : "");
  const cases: Table = {
    columns: [
      { label: "Type", width: 24 }, { label: "Payroll", width: 20 }, { label: "Asked or raised by", width: 24 }, { label: "On (WAT)", kind: "moment", width: 20 }, { label: "Status", width: 28 },
      { label: "Decided, reviewed or resolved by", width: 28 }, { label: "Decided at (WAT)", kind: "moment", width: 20 }, { label: "Due", kind: "day", width: 14 }, { label: "Outcome and notes", width: 50 }, { label: "Difference (NGN)", kind: "money" },
    ],
    rows: [
      ...r.exceptions.items.map((e): Cell[] => [
        "Sole-operator approval", e.label, e.requestedBy, e.requestedAt, e.status === "USED" ? "Used for the approval" : e.status === "REVOKED" ? "Ended" : "Granted, not yet used",
        e.reviewedBy ?? "", null, e.reviewDueOn ?? null, [reviewText(e.review), e.outcome ? (e.outcome === "CONCERNS" ? "concerns recorded" : "confirmed") : "", e.revokeReason ?? ""].filter(Boolean).join("; "), null,
      ]),
      ...r.twoPerson.items.map((t): Cell[] => [
        "Two-person approval", t.label, t.preparedBy ?? "", t.approvedAt, "Compensating control, not independent review", t.approvedBy, t.approvedAt, null,
        `The preparer reviewed their own payroll; the approver examined the evidence. Examined: ${t.examination || "(nothing recorded)"}`, null,
      ]),
      ...r.waivers.requested.map((w): Cell[] => [
        "Reconciliation waiver", w.label, w.requestedBy, w.requestedAt, words(w.status), w.decidedBy ?? "", w.decidedAt, w.followUpDueOn ?? null,
        w.followUpStatus === "OPEN" ? "Follow-up open" : w.followUpStatus === "DONE" ? "Follow-up done: tied out" : "", w.difference,
      ]),
      ...r.findings.items.map((f): Cell[] => [
        "Critical finding", f.label, f.raisedBy, f.raisedAt, f.status === "OPEN" ? "Open" : "Resolved", f.resolvedBy ?? "", f.resolvedAt, null, `${f.category}: ${f.description}${f.resolution ? `. Resolution: ${f.resolution}` : ""}`, null,
      ]),
    ],
  };

  const outstanding: Table = {
    columns: [{ label: "Item", width: 44 }, { label: "Payroll", width: 20 }, { label: "Responsible or asked by", width: 26 }, { label: "Due", kind: "day", width: 14 }, { label: "State", width: 14 }, { label: "Difference (NGN)", kind: "money" }],
    rows: [
      ...r.exceptions.items.filter((e) => e.review === "OVERDUE" || e.review === "OUTSTANDING").map((e): Cell[] => ["Independent review of a sole-operator approval", e.label, e.requestedBy, e.reviewDueOn ?? null, e.review === "OVERDUE" ? "Overdue" : "Waiting", null]),
      ...r.waivers.followUps.map((f): Cell[] => ["Waiver follow-up: tie the payroll out for real", `${f.periodName} run ${f.runNumber}`, f.requestedBy, f.dueOn || null, words(f.state), koboToString(f.differenceKobo)]),
    ],
  };

  const notes = [
    r.exceptions.items.length >= r.rowsLimit || r.waivers.requested.length >= r.rowsLimit || r.findings.items.length >= r.rowsLimit || r.payrolls.length >= r.rowsLimit
      ? `A list stopped at ${r.rowsLimit} rows; the counts in the control summary are complete.`
      : "",
  ].filter(Boolean);

  // the content the reference covers: the report's own figures, never the layout or the time it was made
  const data = { company: r.company, period, summary, attention, people, staffChanges, payrolls, cases, outstanding };
  const reference = createHash("sha256").update(JSON.stringify(data)).digest("hex");
  return { ...data, notes, meta, reference, title: "Payroll controls report" };
}
export type ExportContent = ReturnType<typeof buildExportContent>;

// ───────────────────────────────────────────── PDF ─────────────────────────────────────────────

type Block = { kind: "title" | "h" | "line" | "bullet" | "note"; text: string; level?: string };

function blocks(c: ExportContent): Block[] {
  const b: Block[] = [];
  b.push({ kind: "title", text: c.title });
  b.push({ kind: "line", text: c.company });
  b.push({ kind: "line", text: `Period: ${c.period.label} (${fmtDay(c.period.from)} to ${fmtDay(c.period.to)})` });
  b.push({ kind: "line", text: `Generated by ${c.meta.generatedBy} (${words(c.meta.generatedByRole)}) on ${fmtMoment(c.meta.generatedAt)} WAT` });

  b.push({ kind: "h", text: "What needs the owner's attention" });
  if (c.attention.length === 0) b.push({ kind: "line", text: "Nothing: the owner is in place, nothing is overdue or open, and every posted payroll is reconciled or waived." });
  for (const a of c.attention) b.push({ kind: "bullet", text: `${a.level}: ${a.text}`, level: a.level });

  b.push({ kind: "h", text: "Control summary" });
  for (const [k, v] of c.summary) b.push({ kind: "line", text: `${k}: ${v}` });

  b.push({ kind: "h", text: "Control responsibilities" });
  for (const row of c.people.rows) {
    const [name, role, kind, counted, why, resp, calc, rev, appr, rec] = row as [string, string, string, string, string, string, number, number, number, number];
    b.push({ kind: "bullet", text: `${name} - ${role} (${kind}). ${counted === "Yes" ? "Counted as a payroll user." : `Not counted: ${why}`}` });
    b.push({ kind: "line", text: `   Can: ${resp || "none of the payroll control steps"}. In the period: calculated ${calc}, reviewed ${rev}, approved ${appr}, reconciled ${rec}.` });
  }
  b.push({ kind: "h", text: "Changes to who can run payroll" });
  if (c.staffChanges.rows.length === 0) b.push({ kind: "line", text: "None in this period." });
  for (const row of c.staffChanges.rows) {
    const [when, by, cause, before, after, effect] = row as [Date, string, string, number, number, string];
    b.push({ kind: "bullet", text: `${fmtMoment(when)}: ${by}, ${cause || "change"}: ${before} to ${after} people${effect ? ` (${effect.toLowerCase()})` : ""}` });
  }

  b.push({ kind: "h", text: "Payroll runs" });
  if (c.payrolls.rows.length === 0) b.push({ kind: "line", text: "No payroll had a step recorded in this period, and none is waiting to be reconciled." });
  for (const row of c.payrolls.rows) {
    const [label, runId, status, cby, cat, rby, rat, aby, aat, tby, tat, arch, selfRev, selfApp] = row as [string, string, string, string, Date | null, string, Date | null, string, Date | null, string, Date | null, Date | null, string, string];
    b.push({ kind: "bullet", text: `${label} (${status}), reference ${runId}` });
    const steps = [
      cat ? `Calculated ${fmtMoment(cat)} by ${cby}` : "",
      rat ? `Reviewed ${fmtMoment(rat)} by ${rby}` : "",
      aat ? `Approved ${fmtMoment(aat)} by ${aby}` : "",
      tat ? `Reconciled ${fmtMoment(tat)} by ${tby}` : "",
      arch ? `Archived ${fmtMoment(arch)}` : "",
    ].filter(Boolean);
    b.push({ kind: "line", text: `   ${steps.length ? steps.join(". ") + "." : "No step recorded in this period."}${selfRev === "Yes" ? " Reviewed by its preparer (small company)." : ""}${selfApp === "Yes" ? " Approved under the sole-operator exception." : ""}` });
  }

  b.push({ kind: "h", text: "Exceptions and waivers" });
  if (c.cases.rows.length === 0) b.push({ kind: "line", text: "None in this period." });
  for (const row of c.cases.rows) {
    const [type, payroll, by, on, status, decidedBy, decidedAt, due, notes, diff] = row as [string, string, string, Date, string, string, Date | null, string | null, string, string | null];
    b.push({ kind: "bullet", text: `${type}: ${payroll}. ${status}. Asked or raised by ${by} on ${fmtMoment(on)}.` });
    const more = [decidedBy ? `By ${decidedBy}${decidedAt ? ` on ${fmtMoment(decidedAt)}` : ""}` : "", due ? `Due ${fmtDay(due)}` : "", diff ? `Difference NGN ${diff}` : "", notes].filter(Boolean);
    if (more.length) b.push({ kind: "line", text: `   ${more.join(". ")}` });
  }

  b.push({ kind: "h", text: "Outstanding reviews and follow-ups" });
  if (c.outstanding.rows.length === 0) b.push({ kind: "line", text: "None." });
  for (const row of c.outstanding.rows) {
    const [item, payroll, who, due, state] = row as [string, string, string, string | null, string];
    b.push({ kind: "bullet", text: `${state}: ${item}, ${payroll}, ${who}${due ? `, due ${fmtDay(due)}` : ""}` });
  }

  b.push({ kind: "h", text: "About this report" });
  for (const n of c.notes) b.push({ kind: "note", text: n });
  b.push({ kind: "line", text: `Report reference ${c.reference.slice(0, 16)} (full: ${c.reference})` });
  b.push({ kind: "note", text: "The reference is recorded with the name of the person who downloaded this report. If a copy is changed, its content no longer matches the record. This report holds no bank, tax or pension identifiers." });
  return b;
}

/** The plain text of the PDF in reading order, for tests and previews. */
export const exportPdfLines = (c: ExportContent): string[] => blocks(c).map((x) => x.text);

const INK = rgb(0.1, 0.12, 0.16);
const MUTED = rgb(0.4, 0.43, 0.48);
const RULE = rgb(0.8, 0.82, 0.85);
const LEVEL_COLOR: Record<string, ReturnType<typeof rgb>> = { "Act now": rgb(0.72, 0.1, 0.1), "Look at": rgb(0.75, 0.45, 0), "For information": rgb(0.2, 0.4, 0.7) };
const PAGE = { w: 595.28, h: 841.89 };
const M = 42;

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of pdfSafe(text).split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= width) line = next;
    else {
      if (line) out.push(line);
      // a single token longer than the line (a long id) is cut so it never runs off the page
      let w = word;
      while (font.widthOfTextAtSize(w, size) > width) {
        let n = w.length;
        while (n > 1 && font.widthOfTextAtSize(w.slice(0, n), size) > width) n--;
        out.push(w.slice(0, n));
        w = w.slice(n);
      }
      line = w;
    }
  }
  if (line) out.push(line);
  return out.length ? out : [""];
}

export async function controlsPdf(c: ExportContent): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  pdf.setTitle(pdfSafe(`${c.title}: ${c.company}`));
  pdf.setAuthor("WorkforcePay");
  pdf.setSubject(pdfSafe(`${c.period.label}, ${c.period.from} to ${c.period.to}`));
  pdf.setKeywords([`reference:${c.reference}`]);
  pdf.setProducer("WorkforcePay");
  pdf.setCreator("WorkforcePay");
  pdf.setCreationDate(c.meta.generatedAt);
  pdf.setModificationDate(c.meta.generatedAt);

  const pages: ReturnType<PDFDocument["addPage"]>[] = [];
  let page = pdf.addPage([PAGE.w, PAGE.h]);
  pages.push(page);
  let y = PAGE.h - M;
  const width = PAGE.w - 2 * M;
  const ensure = (need: number) => {
    if (y - need < M + 30) {
      page = pdf.addPage([PAGE.w, PAGE.h]);
      pages.push(page);
      y = PAGE.h - M;
    }
  };
  for (const blk of blocks(c)) {
    if (blk.kind === "title") {
      ensure(40);
      page.drawText(pdfSafe(blk.text), { x: M, y: y - 18, size: 20, font: bold, color: INK });
      y -= 30;
      page.drawLine({ start: { x: M, y }, end: { x: PAGE.w - M, y }, thickness: 1, color: RULE });
      y -= 12;
    } else if (blk.kind === "h") {
      ensure(40);
      y -= 10;
      page.drawText(pdfSafe(blk.text), { x: M, y: y - 11, size: 12, font: bold, color: INK });
      y -= 16;
      page.drawLine({ start: { x: M, y }, end: { x: PAGE.w - M, y }, thickness: 0.5, color: RULE });
      y -= 6;
    } else {
      const size = blk.kind === "note" ? 8 : 9.5;
      const indent = blk.kind === "bullet" ? 10 : 0;
      const lines = wrap(blk.text, blk.kind === "note" ? font : font, size, width - indent);
      ensure(lines.length * (size + 3) + 3);
      const color = blk.kind === "note" ? MUTED : (blk.level && LEVEL_COLOR[blk.level]) || INK;
      if (blk.kind === "bullet") page.drawText("-", { x: M, y: y - size, size, font, color: MUTED });
      for (const l of lines) {
        page.drawText(l, { x: M + indent, y: y - size, size, font, color });
        y -= size + 3;
      }
      y -= 2;
    }
  }
  // footer on every page: company, reference, page n of N
  pages.forEach((pg, i) => {
    const left = pdfSafe(`${c.company} | ${c.title} | Report reference ${c.reference.slice(0, 16)}`);
    pg.drawLine({ start: { x: M, y: M + 14 }, end: { x: PAGE.w - M, y: M + 14 }, thickness: 0.5, color: RULE });
    pg.drawText(left, { x: M, y: M, size: 7.5, font, color: MUTED });
    const right = `Page ${i + 1} of ${pages.length}`;
    pg.drawText(right, { x: PAGE.w - M - font.widthOfTextAtSize(right, 7.5), y: M, size: 7.5, font, color: MUTED });
  });
  return pdf.save();
}

// ───────────────────────────────────────────── Excel ─────────────────────────────────────────────

const ALIGN_TOP = { vertical: "top" as const, wrapText: true };

function addTable(wb: ExcelJS.Workbook, name: string, t: Table) {
  const ws = wb.addWorksheet(name);
  ws.addRow(t.columns.map((c) => c.label));
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).alignment = ALIGN_TOP;
  ws.views = [{ state: "frozen", ySplit: 1 }];
  t.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = c.width ?? Math.min(48, Math.max(12, c.label.length + 4));
    if (c.kind === "moment") col.numFmt = "dd mmm yyyy hh:mm";
    else if (c.kind === "day") col.numFmt = "dd mmm yyyy";
    else if (c.kind === "money") col.numFmt = "#,##0.00";
    else if (c.kind === "count") col.numFmt = "0";
  });
  for (const row of t.rows) {
    ws.addRow(
      row.map((v, i) => {
        const kind = t.columns[i].kind;
        if (v === null || v === undefined || v === "") return null;
        if (kind === "moment") return v instanceof Date ? wat(v) : null; // shown as West Africa Time
        if (kind === "day") return typeof v === "string" ? new Date(`${v.slice(0, 10)}T00:00:00Z`) : v;
        if (kind === "money" || kind === "count") return typeof v === "number" ? v : Number(v);
        return v instanceof Date ? fmtMoment(v) : v;
      }),
    );
  }
  ws.eachRow((r) => (r.alignment = ALIGN_TOP));
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: t.columns.length } };
  return ws;
}

export async function controlsWorkbook(c: ExportContent): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "WorkforcePay";
  wb.title = `${c.title}: ${c.company}`;
  wb.subject = `${c.period.label}, ${c.period.from} to ${c.period.to}`;
  wb.created = c.meta.generatedAt;
  wb.modified = c.meta.generatedAt;
  wb.keywords = `reference:${c.reference}`;

  const sum = wb.addWorksheet("Control summary");
  sum.columns = [{ width: 52 }, { width: 70 }];
  const put = (a: string, b: string | number = "", boldRow = false) => {
    const r = sum.addRow([a, b]);
    r.alignment = ALIGN_TOP;
    if (boldRow) r.font = { bold: true };
  };
  put(c.title, "", true);
  put("Company", c.company);
  put("Period", `${c.period.label} (${fmtDay(c.period.from)} to ${fmtDay(c.period.to)})`);
  put("Generated by", `${c.meta.generatedBy} (${words(c.meta.generatedByRole)})`);
  put("Generated at (WAT)", fmtMoment(c.meta.generatedAt));
  put("Report reference", c.reference.slice(0, 16));
  put("Full reference", c.reference);
  put("");
  put("What needs the owner's attention", "", true);
  if (c.attention.length === 0) put("Nothing", "The owner is in place, nothing is overdue or open, and every posted payroll is reconciled or waived.");
  for (const a of c.attention) put(a.level, a.text);
  put("");
  put("Control summary", "", true);
  for (const [k, v] of c.summary) put(k, v);
  for (const n of c.notes) put("Note", n);
  put("");
  put("About this report", "The reference is recorded with the name of the person who downloaded this report. If a copy is changed its content no longer matches the record. It holds no bank, tax or pension identifiers.");

  addTable(wb, "User responsibilities", c.people);
  addTable(wb, "Staff changes", c.staffChanges);
  addTable(wb, "Payroll runs", c.payrolls);
  addTable(wb, "Exceptions and waivers", c.cases);
  addTable(wb, "Outstanding reviews", c.outstanding);

  // lock every sheet with a password that is made here and thrown away: filtering and sorting still work, editing a cell does not
  const secret = randomBytes(18).toString("base64");
  for (const ws of wb.worksheets) await ws.protect(secret, { autoFilter: true, sort: true, selectLockedCells: true, selectUnlockedCells: true, formatColumns: true });
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}
