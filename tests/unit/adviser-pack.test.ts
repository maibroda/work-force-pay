import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { ADVISER_QUESTIONS, adviserPackPdf, adviserPackWorkbook, packLines, PACK_STATEMENT, type AdviserPack } from "@/lib/adviser-pack";
import { POLICY_REFS } from "@/lib/policy-register";

/**
 * Legal governance, PIECE G6 (docs/plans/legal-governance-g6-explain-back.md; the founder's choices of 2026-12-03): the Legal Adviser Pack, as a PDF to read and an Excel workbook to filter. It is a snapshot of how the company has set up seven payroll policies and what
 * the register records about their legal review. It holds NO employee data (no name, number, pay or sickness) and never says a policy is lawful or approved. Pure: the pack below is invented.
 */
const policy = (ref: string, over: Partial<AdviserPack["policies"][number]> = {}): AdviserPack["policies"][number] => ({
  ref,
  name: `Policy ${ref} name`,
  category: "Pay",
  governs: ["A setting", "Another setting"],
  summary: `Company policy ${ref}: what the software does today.`,
  configuration: [{ label: "Leave pay percentage", value: "2.5% (payroll rule 2026.1)" }],
  status: "OUTSTANDING",
  statusLabel: "Outstanding",
  valuesState: "MISSING",
  valuesStateLabel: "No approved values recorded",
  approvedValues: null,
  differences: [],
  reviews: [],
  questions: ADVISER_QUESTIONS[ref as keyof typeof ADVISER_QUESTIONS] ? [...ADVISER_QUESTIONS[ref as keyof typeof ADVISER_QUESTIONS]] : [],
  ...over,
});

const reviewed = policy("P2", {
  status: "APPROVED_WITH_AMENDMENTS",
  statusLabel: "Approved with amendments",
  valuesState: "DIFFERENT",
  valuesStateLabel: "Configuration differs from the approved values",
  approvedValues: [{ label: "Leave pay percentage", value: "3%" }],
  differences: [{ label: "Leave pay percentage", where: "payroll rule 2026.1", approved: "3%", actual: "2.5%" }],
  reviews: [
    {
      outcome: "APPROVED_WITH_AMENDMENTS",
      outcomeLabel: "Approved with amendments",
      reviewerName: "A. Adviser",
      reviewerFirm: "Example Advisers LLP",
      reviewerCapacity: "Employment law adviser",
      submittedOn: "2026-11-30",
      reviewedOn: "2026-12-01",
      approvedWording: "Leave pay of 3% of the Basic part of the pay.",
      requiredAmendments: "Raise the percentage to 3%.",
      enteredBy: "Ngozi Records",
      evidence: [{ title: "Advice letter", reference: "Letter of 1 December 2026, ref EX-1", description: null }],
      approvedValues: [{ label: "Leave pay percentage", value: "3%" }],
      founderDecision: null,
    },
  ],
});

const pack = (): AdviserPack => ({
  generatedOn: "2026-12-03",
  generatedBy: "Funmi Founder",
  company: { name: "Example Facilities Ltd" },
  production: true,
  registerKept: "the company itself",
  policies: POLICY_REFS.map((r) => (r === "P2" ? reviewed : policy(r))),
  activations: [{ kind: "Switch hourly pay on", status: "Refused: a review does not approve it", requestedBy: "Ada Payroll", requestedOn: "2026-12-02", decidedBy: null, decidedOn: "2026-12-02" }],
  findings: [{ policyRef: "P2", open: 1, byFollowUp: { OPEN: 1 } }],
  statement: PACK_STATEMENT,
});

describe("the questions for the adviser", () => {
  it("has questions for every policy P1 to P7, and the retention and access questions the founder left to the adviser under P7", () => {
    for (const ref of POLICY_REFS) expect(ADVISER_QUESTIONS[ref].length).toBeGreaterThan(0);
    const p7 = ADVISER_QUESTIONS.P7.join(" ");
    expect(p7).toMatch(/how long/i);
    expect(p7).toMatch(/fewer people|who may read|who can read/i);
  });

  it("asks and never answers: no question says that a policy is lawful or approved", () => {
    const all = POLICY_REFS.flatMap((r) => ADVISER_QUESTIONS[r]).join(" ");
    expect(all).not.toMatch(/is lawful|is legal|is compliant|has been approved by/i);
  });
});

describe("the statement the pack carries", () => {
  it("says it is a snapshot and not a legal opinion, that a review status is what a named person recorded from written advice, and that it holds no employee data", () => {
    expect(PACK_STATEMENT).toMatch(/snapshot/i);
    expect(PACK_STATEMENT).toMatch(/not a legal opinion/i);
    expect(PACK_STATEMENT).toMatch(/recorded/i);
    expect(PACK_STATEMENT).toMatch(/no employee/i);
  });

  it("never claims compliance or legal approval", () => {
    expect(PACK_STATEMENT).not.toMatch(/\bis (legally )?(lawful|compliant|approved)\b|complies with the law|guarantee/i);
  });
});

describe("the pack in reading order", () => {
  it("has the statement, every policy with its status and what it governs, and each question", () => {
    const text = packLines(pack()).join("\n");
    expect(text).toContain(PACK_STATEMENT);
    for (const ref of POLICY_REFS) expect(text).toContain(`${ref} `);
    expect(text).toContain("Policy P3 name");
    expect(text).toContain("Outstanding");
    for (const q of ADVISER_QUESTIONS.P1) expect(text).toContain(q);
  });

  it("has a review's reviewer, firm, dates, approved wording, amendments, evidence reference and the approved values against today's settings", () => {
    const text = packLines(pack()).join("\n");
    for (const s of ["A. Adviser", "Example Advisers LLP", "Employment law adviser", "2026-12-01", "Leave pay of 3% of the Basic part of the pay.", "Raise the percentage to 3%.", "Letter of 1 December 2026, ref EX-1", "3%", "2.5%", "payroll rule 2026.1"]) expect(text).toContain(s);
  });

  it("has the activation log and the open payroll findings by policy, with no free text", () => {
    const text = packLines(pack()).join("\n");
    expect(text).toContain("Switch hourly pay on");
    expect(text).toContain("Refused: a review does not approve it");
    expect(text).toMatch(/P2.*1 open/);
  });
});

describe("the PDF", () => {
  it("is a real PDF of several pages, with the company and the date in its title", async () => {
    const bytes = await adviserPackPdf(pack());
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(3);
    expect(doc.getTitle()).toMatch(/Example Facilities Ltd/);
    expect(doc.getTitle()).toMatch(/2026-12-03/);
  });

  it("grows with the content: a pack with long review histories has more pages", async () => {
    const small = await PDFDocument.load(await adviserPackPdf(pack()));
    const big = pack();
    big.policies[1] = { ...reviewed, ref: "P2", reviews: Array.from({ length: 12 }, () => reviewed.reviews[0]) };
    const long = await PDFDocument.load(await adviserPackPdf(big));
    expect(long.getPageCount()).toBeGreaterThan(small.getPageCount());
  });
});

describe("the workbook", () => {
  const load = async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await adviserPackWorkbook(pack())) as never);
    return wb;
  };

  it("has the sheets a reviewer filters, and none that could hold an employee", async () => {
    const wb = await load();
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Read me", "Policies", "Settings", "Reviews", "Evidence", "Questions", "Activations", "Findings"]);
  });

  it("has one row for each policy, one header row, and the statement on the first sheet", async () => {
    const wb = await load();
    expect(wb.getWorksheet("Policies")!.rowCount).toBe(1 + POLICY_REFS.length);
    const readMe = wb.getWorksheet("Read me")!;
    const cells: string[] = [];
    readMe.eachRow((row) => row.eachCell((c) => cells.push(String(c.value ?? ""))));
    expect(cells.join(" ")).toContain(PACK_STATEMENT);
  });

  it("lists a review once, its evidence apart, and each setting with what was approved and what is set", async () => {
    const wb = await load();
    expect(wb.getWorksheet("Reviews")!.rowCount).toBe(2);
    expect(wb.getWorksheet("Evidence")!.rowCount).toBe(2);
    const settings = wb.getWorksheet("Settings")!;
    const rows: string[][] = [];
    settings.eachRow((r) => rows.push((r.values as unknown[]).slice(1).map((v) => String(v ?? ""))));
    expect(rows.some((r) => r.includes("3%") && r.includes("2.5%"))).toBe(true);
  });
});
