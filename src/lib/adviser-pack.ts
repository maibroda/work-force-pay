/**
 * Legal governance, PIECE G6 (docs/plans/legal-governance-g6-explain-back.md; the founder's choices of 2026-12-03): the Legal Adviser Pack, the document the founder gives an external adviser to review the seven payroll policies, as a PDF to read and an Excel workbook to
 * filter. Pure: no database, no framework. The data is gathered by src/server/services/adviser-pack.ts, which reads company-level policy records ONLY.
 *
 * The pack is a SNAPSHOT. It holds no employee's name, number, pay, sickness or medical information, and it never says that a policy is lawful, compliant or approved in law: a review status is what a named person recorded from an adviser's written advice.
 * The questions for the adviser are the questions of docs/legal-review/hourly-payroll-policies-review.md (section 3) and the open questions the founder left to the adviser under P7.
 */
import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { pdfSafe } from "./payslip-pdf";
import type { PolicyRef } from "./policy-register";

export const PACK_STATEMENT =
  "This pack is a snapshot, taken when it was generated, of how the company has set up seven payroll policies and of what the policy register records about their legal review. It is not a legal opinion. The policies are the company's own, approved by its founder as business decisions: being in this pack does not make any of them lawful, compliant or approved by any authority. A review status is what a named person recorded from an adviser's written advice, with its evidence: the software never fills in a reviewer, a date, an outcome or any wording of its own. The pack contains no employee's name, number, pay, sickness or medical information.";

export const ADVISER_QUESTIONS: Record<PolicyRef, readonly string[]> = {
  P1: [
    "Is a paid-sickness entitlement of 5 days a year, after 12 months' service, for people paid by the hour, compatible with any statutory or contractual minimum that applies to these workers and to casual or part-time work?",
    "What certificate must be accepted, and when?",
    "Is the entitlement counted per leave year or per calendar year?",
  ],
  P2: [
    "Is 2.5% of the Basic part of pay an acceptable way to provide annual leave pay to people paid by the hour, or is a minimum owed (for example on all pay, or a number of days)?",
    "If Basic is a small share of gross in the company's salary structures, does the result still meet any minimum?",
  ],
  P3: [
    "Is averaging gross earnings over 3 months acceptable for paid sickness and public holidays?",
    "Which earnings should qualify? Weekday, weekend and public holiday hours count; leave pay, sick pay, holiday pay and any allowance outside hours are excluded.",
    "Should overtime, premiums or allowances be in or out?",
  ],
  P4: ["Is a 12-month wait lawful for each of annual leave, paid sick days, paid public holidays not worked and leave pay, and does it apply to staff paid by the hour?"],
  P5: [
    "Are leave pay, sick pay and holiday pay taxable and pensionable as part of gross?",
    "How are the pension and NHF taken from a supplementary payment relieved for PAYE? (On a supplementary payroll, the pension and NHF taken from the supplementary pay itself are not yet treated as reliefs against that pay's own PAYE.)",
  ],
  P6: [
    "May an overpayment of holiday pay be recovered from later pay under the cap of 33.33% on deductions, with the remainder carried forward?",
    "What consent, notice, written authority or cap does the law require, and what happens when the person leaves?",
  ],
  P7: [
    "Is the handling of sickness records, the certificate store and the record of who opened them appropriate under the data protection rules?",
    "How long may sickness records be kept, and when must they be erased or anonymised? They are in no retention rule today.",
    "Should fewer people be able to read sickness records (for example HR only, not the company administrator or the founder)?",
    "Is recording who opened a sickness record by reference and count, and not by person, a sufficient access record?",
  ],
};

export interface PackReview {
  outcome: string;
  outcomeLabel: string;
  reviewerName: string | null;
  reviewerFirm: string | null;
  reviewerCapacity: string | null;
  submittedOn: string | null;
  reviewedOn: string | null;
  approvedWording: string | null;
  requiredAmendments: string | null;
  enteredBy: string | null;
  evidence: Array<{ title: string; reference: string; description: string | null }>;
  approvedValues: Array<{ label: string; value: string }> | null;
  founderDecision: { kind: string; decision: string; supportingReference: string; decidedBy: string; decidedOn: string } | null;
}

export interface PackPolicy {
  ref: string;
  name: string;
  category: string;
  governs: string[];
  summary: string;
  /** What is set up in the company today, in words. */
  configuration: Array<{ label: string; value: string }>;
  status: string;
  statusLabel: string;
  valuesState: string;
  valuesStateLabel: string;
  approvedValues: Array<{ label: string; value: string }> | null;
  differences: Array<{ label: string; where: string; approved: string; actual: string }>;
  /** Newest first. */
  reviews: PackReview[];
  questions: string[];
}

export interface PackActivation {
  kind: string;
  status: string;
  requestedBy: string;
  requestedOn: string;
  decidedBy: string | null;
  decidedOn: string | null;
}

export interface PackFindingCount {
  policyRef: string;
  open: number;
  byFollowUp: Record<string, number>;
}

export interface AdviserPack {
  generatedOn: string;
  generatedBy: string;
  company: { name: string };
  production: boolean;
  registerKept: string;
  policies: PackPolicy[];
  activations: PackActivation[];
  findings: PackFindingCount[];
  statement: string;
}

const dash = (s: string | null | undefined) => (s && s.trim() ? s : "-");
const decision = (d: NonNullable<PackReview["founderDecision"]>) => `${d.kind}: ${d.decision} (${d.supportingReference}); ${d.decidedBy}, ${d.decidedOn}`;

/** The plain-text content in reading order (everything the PDF and the workbook hold), for tests and previews. */
export function packLines(p: AdviserPack): string[] {
  const out: string[] = ["Legal Adviser Pack", `${p.company.name}`, `Generated ${p.generatedOn} by ${p.generatedBy}`, p.statement, `Production company: ${p.production ? "yes" : "no"}. Register kept by ${p.registerKept}.`];
  for (const x of p.policies) {
    out.push(`${x.ref} ${x.name} (${x.category})`, `Review status: ${x.statusLabel}`, x.summary, `Governs: ${x.governs.join("; ")}`);
    for (const c of x.configuration) out.push(`Setting today: ${c.label}: ${c.value}`);
    out.push(x.valuesStateLabel);
    for (const v of x.approvedValues ?? []) out.push(`Approved value: ${v.label}: ${v.value}`);
    for (const d of x.differences) out.push(`${d.label} is ${d.actual} in ${d.where} (approved: ${d.approved}).`);
    for (const r of x.reviews) {
      out.push(`Review: ${r.outcomeLabel}; ${dash(r.reviewerName)}, ${dash(r.reviewerFirm)} (${dash(r.reviewerCapacity)}); submitted ${dash(r.submittedOn)}, reviewed ${dash(r.reviewedOn)}; entered by ${dash(r.enteredBy)}`);
      if (r.approvedWording) out.push(`Approved wording: ${r.approvedWording}`);
      if (r.requiredAmendments) out.push(`${r.outcome === "CONFLICT" ? "Findings and recommended amendments" : "Required amendments"}: ${r.requiredAmendments}`);
      for (const v of r.approvedValues ?? []) out.push(`Approved by this review: ${v.label}: ${v.value}`);
      for (const e of r.evidence) out.push(`Evidence: ${e.title}: ${e.reference}${e.description ? ` (${e.description})` : ""}`);
      if (r.founderDecision) out.push(`Founder's decision: ${decision(r.founderDecision)}`);
    }
    out.push(...x.questions);
  }
  for (const a of p.activations) out.push(`${a.kind} | ${a.status} | asked by ${a.requestedBy} on ${a.requestedOn}${a.decidedOn ? `; decided ${a.decidedOn}${a.decidedBy ? ` by ${a.decidedBy}` : ""}` : ""}`);
  for (const f of p.findings) out.push(`${f.policyRef}: ${f.open} open (${Object.entries(f.byFollowUp).map(([k, n]) => `${k.toLowerCase().replace(/_/g, " ")} ${n}`).join(", ") || "none"})`);
  return out;
}

// ─────────────────────────────── the PDF ───────────────────────────────

const INK = rgb(0.1, 0.12, 0.16);
const MUTED = rgb(0.4, 0.43, 0.48);
const RULE = rgb(0.8, 0.82, 0.85);
const PAGE = { w: 595.28, h: 841.89 };
const M = 42;
const FOOT = 52;

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of pdfSafe(text).split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      let w = word;
      // a word longer than the line is cut, so it can never run off the page
      while (font.widthOfTextAtSize(w, size) > width) {
        let n = w.length - 1;
        while (n > 1 && font.widthOfTextAtSize(w.slice(0, n), size) > width) n--;
        if (line) {
          out.push(line);
          line = "";
        }
        out.push(w.slice(0, n));
        w = w.slice(n);
      }
      const next = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(next, size) <= width) line = next;
      else {
        out.push(line);
        line = w;
      }
    }
    out.push(line);
  }
  return out;
}

/** A writer that starts a new page when the next lines do not fit, so a long review history never runs off the page. */
class Flow {
  page!: PDFPage;
  y = 0;
  constructor(
    readonly doc: PDFDocument,
    readonly font: PDFFont,
    readonly bold: PDFFont,
  ) {
    this.newPage();
  }
  get width() {
    return PAGE.w - 2 * M;
  }
  newPage() {
    this.page = this.doc.addPage([PAGE.w, PAGE.h]);
    this.y = PAGE.h - M;
  }
  ensure(h: number) {
    if (this.y - h < FOOT) this.newPage();
  }
  gap(h: number) {
    this.y -= h;
  }
  rule() {
    this.ensure(8);
    this.page.drawLine({ start: { x: M, y: this.y }, end: { x: PAGE.w - M, y: this.y }, thickness: 0.5, color: RULE });
    this.y -= 6;
  }
  para(t: string, o: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; indent?: number; gap?: number } = {}) {
    const size = o.size ?? 9;
    const font = o.bold ? this.bold : this.font;
    const x = M + (o.indent ?? 0);
    for (const l of wrap(t, font, size, this.width - (o.indent ?? 0))) {
      this.ensure(size + 3);
      this.y -= size + 3;
      this.page.drawText(l, { x, y: this.y, size, font, color: o.color ?? INK });
    }
    this.y -= o.gap ?? 2;
  }
  heading(t: string, size = 12) {
    this.ensure(size * 2 + 8);
    this.y -= 6;
    this.para(t, { size, bold: true, gap: 3 });
    this.rule();
  }
}

export async function adviserPackPdf(p: AdviserPack): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(pdfSafe(`Legal Adviser Pack: ${p.company.name}, ${p.generatedOn}`));
  doc.setAuthor(pdfSafe(p.company.name));
  doc.setSubject("A snapshot of the payroll policy register: not a legal opinion");
  const f = new Flow(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold));

  f.para("Legal Adviser Pack", { size: 20, bold: true, gap: 4 });
  f.para(p.company.name, { size: 12, bold: true, gap: 2 });
  f.para(`Generated ${p.generatedOn} by ${p.generatedBy}. Production company: ${p.production ? "yes" : "no"}. The register is kept by ${p.registerKept}.`, { color: MUTED, gap: 6 });
  f.para("Please read first", { bold: true, size: 10, gap: 1 });
  f.para(p.statement, { gap: 6 });

  f.heading("The seven policies at a glance");
  for (const x of p.policies) {
    const settings = x.valuesState === "NO_SETTINGS" ? "no setting to compare" : x.valuesStateLabel.toLowerCase();
    f.para(`${x.ref}  ${x.name}: ${x.statusLabel}; ${settings}`, { size: 9, gap: 1 });
  }

  for (const x of p.policies) {
    f.heading(`${x.ref}  ${x.name} (${x.category})`);
    f.para("The company's policy, as the software does it today", { bold: true, color: MUTED, size: 8.5, gap: 1 });
    f.para(x.summary, { gap: 2 });
    f.para(`It governs: ${x.governs.join("; ")}`, { color: MUTED, size: 8.5, gap: 3 });
    if (x.configuration.length) {
      f.para("Set up in the company today", { bold: true, color: MUTED, size: 8.5, gap: 1 });
      for (const c of x.configuration) f.para(`${c.label}: ${c.value}`, { indent: 8, gap: 0 });
      f.gap(3);
    }
    f.para(`Review status: ${x.statusLabel}`, { bold: true, gap: 1 });
    f.para(x.valuesStateLabel, { color: MUTED, size: 8.5, gap: 1 });
    for (const v of x.approvedValues ?? []) f.para(`Approved by the latest review: ${v.label}: ${v.value}`, { indent: 8, size: 8.5, gap: 0 });
    for (const d of x.differences) f.para(`${d.label} is ${d.actual} in ${d.where} (approved: ${d.approved}).`, { indent: 8, size: 8.5, bold: true, gap: 0 });
    f.gap(3);
    if (!x.reviews.length) f.para("No review has been recorded.", { color: MUTED, gap: 3 });
    for (const r of x.reviews) {
      f.para(`${r.outcomeLabel}: ${dash(r.reviewerName)}, ${dash(r.reviewerFirm)} (${dash(r.reviewerCapacity)})`, { bold: true, indent: 8, gap: 0 });
      f.para(`Submitted ${dash(r.submittedOn)}, reviewed ${dash(r.reviewedOn)}; entered by ${dash(r.enteredBy)}`, { indent: 8, size: 8.5, color: MUTED, gap: 1 });
      if (r.approvedWording) f.para(`Approved wording: ${r.approvedWording}`, { indent: 8, size: 8.5, gap: 1 });
      if (r.requiredAmendments) f.para(`${r.outcome === "CONFLICT" ? "Findings and recommended amendments" : "Required amendments"}: ${r.requiredAmendments}`, { indent: 8, size: 8.5, gap: 1 });
      for (const v of r.approvedValues ?? []) f.para(`Approved by this review: ${v.label}: ${v.value}`, { indent: 8, size: 8.5, gap: 0 });
      for (const e of r.evidence) f.para(`Evidence: ${e.title}: ${e.reference}${e.description ? ` (${e.description})` : ""}`, { indent: 8, size: 8.5, gap: 0 });
      if (r.founderDecision) f.para(`Founder's decision: ${decision(r.founderDecision)}`, { indent: 8, size: 8.5, gap: 0 });
      f.gap(4);
    }
    f.para("Questions for the adviser", { bold: true, gap: 1 });
    x.questions.forEach((q, i) => f.para(`${i + 1}. ${q}`, { indent: 8, size: 8.5, gap: 1 }));
  }

  f.heading("Switching on hourly pay and the recovery of overpaid holiday pay");
  f.para("In a production company these two switches can be turned on only through a request that a second, granted person approves, and only while the legal reviews they depend on are recorded as approved. Every request, refused ones too, is kept.", { size: 8.5, color: MUTED, gap: 3 });
  if (!p.activations.length) f.para("No request has been made.", { color: MUTED });
  for (const a of p.activations) f.para(`${a.kind} | ${a.status} | asked by ${a.requestedBy} on ${a.requestedOn}${a.decidedOn ? `; decided ${a.decidedOn}${a.decidedBy ? ` by ${a.decidedBy}` : ""}` : ""}`, { size: 8.5, gap: 1 });

  f.heading("Payroll findings by policy");
  f.para("A payroll that uses hourly pay or a recovery while a policy it depends on is not approved shows one finding for each policy. These are the findings still open on current payrolls: counts only, no names.", { size: 8.5, color: MUTED, gap: 3 });
  if (!p.findings.length) f.para("No payroll has an open compliance finding.", { color: MUTED });
  for (const x of p.findings) f.para(`${x.policyRef}: ${x.open} open (${Object.entries(x.byFollowUp).map(([k, n]) => `${k.toLowerCase().replace(/_/g, " ")} ${n}`).join(", ") || "none"})`, { size: 8.5, gap: 1 });

  // a footer on every page, with the page count and the plain caution
  const pages = doc.getPages();
  pages.forEach((pg, i) => {
    pg.drawLine({ start: { x: M, y: FOOT - 8 }, end: { x: PAGE.w - M, y: FOOT - 8 }, thickness: 0.5, color: RULE });
    pg.drawText(pdfSafe(`Legal Adviser Pack | ${p.company.name} | generated ${p.generatedOn} | page ${i + 1} of ${pages.length}`), { x: M, y: FOOT - 20, size: 7.5, font: f.font, color: MUTED });
    pg.drawText("A snapshot, not a legal opinion. It holds no employee data.", { x: M, y: FOOT - 30, size: 7.5, font: f.font, color: MUTED });
  });
  return doc.save();
}

// ───────────────────────────── the workbook ─────────────────────────────

export async function adviserPackWorkbook(p: AdviserPack): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "WorkforcePay";
  const sheet = (name: string, head: string[], rows: Array<Array<string | number>>, widths: number[] = []) => {
    const ws = wb.addWorksheet(name);
    ws.addRow(head);
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    rows.forEach((r) => ws.addRow(r));
    head.forEach((_, i) => (ws.getColumn(i + 1).width = widths[i] ?? 22));
    if (rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1 + rows.length, column: head.length } };
    ws.eachRow((row) => row.eachCell((c) => (c.alignment = { vertical: "top", wrapText: true })));
    return ws;
  };

  const readMe = wb.addWorksheet("Read me");
  readMe.getColumn(1).width = 110;
  readMe.addRow(["Legal Adviser Pack"]).font = { bold: true, size: 14 };
  readMe.addRow([p.company.name]);
  readMe.addRow([`Generated ${p.generatedOn} by ${p.generatedBy}. Production company: ${p.production ? "yes" : "no"}. The register is kept by ${p.registerKept}.`]);
  readMe.addRow([""]);
  readMe.addRow([p.statement]);
  readMe.getCell("A5").alignment = { wrapText: true, vertical: "top" };
  readMe.getRow(5).height = 120;

  sheet(
    "Policies",
    ["Ref", "Policy", "Category", "Review status", "Latest review", "Reviewer", "Firm", "Settings against approved values", "Company policy as built"],
    p.policies.map((x) => [x.ref, x.name, x.category, x.statusLabel, x.reviews[0]?.reviewedOn ?? "", x.reviews[0]?.reviewerName ?? "", x.reviews[0]?.reviewerFirm ?? "", x.valuesStateLabel, x.summary]),
    [7, 34, 12, 24, 14, 22, 24, 38, 80],
  );

  const settings: Array<Array<string | number>> = [];
  for (const x of p.policies) {
    const differing = new Set(x.differences.map((d) => d.label));
    for (const v of x.approvedValues ?? []) {
      if (differing.has(v.label)) for (const d of x.differences.filter((y) => y.label === v.label)) settings.push([x.ref, v.label, d.approved, d.actual, d.where, "Differs"]);
      else settings.push([x.ref, v.label, v.value, v.value, "", "Matches"]);
    }
    if (!x.approvedValues) for (const c of x.configuration) settings.push([x.ref, c.label, "", c.value, "", x.valuesState === "NO_SETTINGS" ? "No setting to compare" : "No approved value recorded"]);
  }
  sheet("Settings", ["Policy", "Setting", "Approved by the latest review", "Configured today", "Where", "Result"], settings, [8, 38, 26, 26, 34, 28]);

  const reviews: Array<Array<string | number>> = [];
  const evidence: Array<Array<string | number>> = [];
  for (const x of p.policies)
    for (const r of x.reviews) {
      reviews.push([x.ref, r.outcomeLabel, r.reviewerName ?? "", r.reviewerFirm ?? "", r.reviewerCapacity ?? "", r.submittedOn ?? "", r.reviewedOn ?? "", r.approvedWording ?? "", r.requiredAmendments ?? "", (r.approvedValues ?? []).map((v) => `${v.label}: ${v.value}`).join("; "), r.enteredBy ?? "", r.founderDecision ? decision(r.founderDecision) : ""]);
      for (const e of r.evidence) evidence.push([x.ref, r.reviewedOn ?? "", e.title, e.reference, e.description ?? ""]);
    }
  sheet("Reviews", ["Policy", "Outcome", "Reviewer", "Firm", "Capacity", "Submitted", "Reviewed", "Approved wording", "Required amendments or findings", "Approved values", "Entered by", "Founder's decision"], reviews, [8, 24, 22, 24, 24, 12, 12, 60, 50, 40, 20, 50]);
  sheet("Evidence", ["Policy", "Reviewed", "Title", "Reference", "Note"], evidence, [8, 12, 34, 50, 40]);
  sheet("Questions", ["Policy", "Question for the adviser"], p.policies.flatMap((x) => x.questions.map((q) => [x.ref, q])), [8, 140]);
  sheet("Activations", ["Switch", "Result", "Asked by", "Asked on", "Decided by", "Decided on"], p.activations.map((a) => [a.kind, a.status, a.requestedBy, a.requestedOn, a.decidedBy ?? "", a.decidedOn ?? ""]), [44, 40, 24, 14, 24, 14]);
  sheet("Findings", ["Policy", "Open findings on current payrolls", "By follow-up status"], p.findings.map((x) => [x.policyRef, x.open, Object.entries(x.byFollowUp).map(([k, n]) => `${k.toLowerCase().replace(/_/g, " ")} ${n}`).join(", ")]), [8, 32, 60]);

  return new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}
