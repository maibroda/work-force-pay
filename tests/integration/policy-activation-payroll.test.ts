/**
 * Legal governance, PIECE G2: what a REAL payroll does for a production client that has hourly pay switched on while the legal reviews are still outstanding (the defence in depth behind the activation gate).
 *
 * The founder's rule of 2026-12-03: a supplementary payroll must still allow names and salary that were left out of a monthly payroll to be treated after it was closed. So the gate looks at what a payroll ACTUALLY PAYS: a payroll that
 * pays no hourly pay and takes no recovery is never held back (not a regular payroll of monthly staff, not a supplementary payroll for a name or a salary that was omitted); a payroll that does pay hourly pay says so as a CRITICAL finding and
 * is refused at submit, approve and lock, with no override, until the reviews are recorded. It changes no setting and no pay figure.
 * The bureau, the client and every person are invented.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { enableBureau, grantAccess } from "@/server/services/bureau";
import { approveOtherEarning, createOtherEarning } from "@/server/services/inputs";
import { approveRun, createPeriod, createSupplementaryRun, lockRun, reviewRun, runPayroll, submitForApproval } from "@/server/services/payroll";
import { explainIssue, signOffReconciliation } from "@/server/services/payroll-controls";
import { clientApproveRun } from "@/server/services/portal";
import { copyStatutoryRules } from "@/server/services/statutory";
import { grantPolicyCapability, recordPolicyReview } from "@/server/services/policy-register";
import { configuredValuesFor } from "@/server/services/policy-values";
import { buildDemoClient, DEMO_MONTH, finishDemoMonth } from "../../prisma/demo-client";
import { isolatedOrg, uid } from "../helpers";

async function person(orgId: string, role: Ctx["role"], label: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@gatepay.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

let bureauId: string;
let demo: Awaited<ReturnType<typeof buildDemoClient>>;
let nov: { id: string };
let recorder: Ctx;

const recordAll = async () => {
  for (const ref of ["P1", "P2", "P3", "P4", "P5"] as const) {
    // the adviser approves what the client has configured; the recorder confirms the pre-filled values
    const configured = await configuredValuesFor(ref, demo.client.id);
    await recordPolicyReview(recorder, ref, {
      approvedValues: Object.keys(configured).length ? configured : undefined,
      outcome: "APPROVED_AS_BUILT",
      reviewerName: "A. Adviser",
      reviewerFirm: "Example Advisers LLP",
      reviewerCapacity: "Employment law adviser",
      submittedOn: "2026-11-30",
      reviewedOn: "2026-12-01",
      approvedWording: "The approved wording.",
      requiredAmendments: "",
      evidence: [{ title: "Advice letter", reference: "Letter of 1 December 2026, ref EX-1" }],
    });
  }
};

/** Explains the findings that need it and signs the reconciliation off, so the run can be submitted. */
const readyToSubmit = async (runId: string) => {
  const need = await db.payrollValidationIssue.findMany({ where: { runId, requiresExplanation: true } });
  for (const f of need) await explainIssue(demo.founder, f.id, "The October joiners now work a whole month");
  await signOffReconciliation(demo.founder, runId, "Same staff as October; two joiners now full-month");
};

const policyFindings = (runId: string) => db.payrollValidationIssue.count({ where: { runId, code: "POLICY_NOT_APPROVED" } });

let approver: Ctx;

beforeAll(async () => {
  const t = await isolatedOrg();
  bureauId = t.org.id;
  const staff = {
    founder: await person(bureauId, "COMPANY_ADMIN", "founder"),
    officer: await person(bureauId, "PAYROLL_ADMIN", "officer"),
    reviewer: await person(bureauId, "FINANCE", "reviewer"),
    hr: await person(bureauId, "HR_ADMIN", "hr"),
  };
  await enableBureau(staff.founder);
  const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
  await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, bureauId));
  demo = await buildDemoClient(staff, { name: `Policy Gate Facilities ${uid()}`, code: `PG${uid()}` });
  // the reviewer cannot also approve (separation of duties, 2026-12-11): a third person approves
  const third = await person(bureauId, "FINANCE", "approver");
  await grantAccess(staff.founder, third.userId, demo.client.id);
  approver = { ...third, orgId: demo.client.id, homeOrgId: bureauId };
  await finishDemoMonth(demo);
  // The client's payroll rules are copies of the shared demonstration company's, and other tests leave far-future versions of their own there (leave pay 10%, another averaging method). The values a review approves are compared with EVERY
  // version in force today or later, so keep only what is in force today: this test is about the gate, not about what other tests left behind (found in CI, where those versions are present).
  await db.payrollRule.deleteMany({ where: { organizationId: demo.client.id, effectiveFrom: { gt: new Date() } } });
  nov = await createPeriod(demo.founder, DEMO_MONTH.year, 11);
  // the founder (super administrator) of the bureau grants the right to record a review to a named person
  const superAdmin = await person(bureauId, "SUPER_ADMIN", "superadmin");
  recorder = await person(bureauId, "AUDITOR", "recorder");
  await grantPolicyCapability(superAdmin, recorder.userId, { capability: "RECORD_REVIEW", reason: "To record the adviser's advice" });
  // hourly pay was switched on before the gate existed; every legal review is still outstanding
  await db.hourlyPaySetting.create({ data: { organizationId: demo.client.id, enabled: true, changedBy: "before the gate", changedByUserId: "x" } });
}, 300_000);

describe("a production client with hourly pay on and every legal review outstanding", () => {
  it("calculates, submits, approves and locks a month that pays no hourly pay: nothing is held back and no setting is touched", async () => {
    const run = await runPayroll(demo.founder, nov.id);
    expect(await policyFindings(run.id)).toBe(0);
    await readyToSubmit(run.id);
    await reviewRun(demo.reviewer, run.id, { comments: "Findings from the calculation are open and accepted for this test." }); // a client onboarded by the bureau requires review (founder decision, 2026-12-10)
    await submitForApproval(demo.founder, run.id);
    await approveRun(approver, run.id);
    await clientApproveRun(demo.approver, run.id, "Figures checked against our records.");
    await lockRun(demo.reviewer, run.id);
    expect((await db.payrollRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("LOCKED");
    expect((await db.hourlyPaySetting.findUniqueOrThrow({ where: { organizationId: demo.client.id } })).enabled).toBe(true);
    expect(await db.auditLog.count({ where: { organizationId: demo.client.id, action: "PAYROLL_BLOCKED_UNAPPROVED_POLICY" } })).toBe(0);
  });

  it("still allows a supplementary payroll for a name and a salary left out of the closed month: created, submitted, approved and locked", async () => {
    // a person who was left out of November's payroll, and the salary they are owed (invented figures), entered as an approved other earning
    const omitted = await db.employee.findFirstOrThrow({ where: { organizationId: demo.client.id }, orderBy: { employeeNumber: "asc" } });
    const earning = await createOtherEarning(demo.founder, { employeeId: omitted.id, periodId: nov.id, name: "November salary omitted from the payroll", amount: 150000, reason: "Left out of the November payroll" });
    await approveOtherEarning(demo.reviewer, earning.id);
    const supp = await createSupplementaryRun(demo.founder, nov.id, "Names and salary omitted from November");
    expect(supp.type).toBe("SUPPLEMENTARY");
    const rec = await db.payrollRecord.findFirstOrThrow({ where: { runId: supp.id, employeeId: omitted.id } });
    expect(Number(rec.totalEarnings)).toBe(150000);
    expect(await policyFindings(supp.id)).toBe(0);
    await reviewRun(demo.reviewer, supp.id, { comments: "Findings from the calculation are open and accepted for this test." }); // a client onboarded by the bureau requires review (founder decision, 2026-12-10)
    await submitForApproval(demo.founder, supp.id);
    await approveRun(approver, supp.id);
    await lockRun(demo.reviewer, supp.id);
    expect((await db.payrollRun.findUniqueOrThrow({ where: { id: supp.id } })).status).toBe("LOCKED");
    expect(await db.auditLog.count({ where: { organizationId: demo.client.id, action: "PAYROLL_BLOCKED_UNAPPROVED_POLICY" } })).toBe(0);
  });

  it("refuses to submit a month that does pay hourly pay, with no override, and keeps the refusal in the audit log; submits it once P1 to P5 are approved as built", async () => {
    const dec = await createPeriod(demo.founder, DEMO_MONTH.year, 12);
    const run = await runPayroll(demo.founder, dec.id);
    // a pay line for an hour worked, put into the calculated payroll directly (the pay engine's own hourly lines are covered by the hourly pay tests)
    const record = await db.payrollRecord.findFirstOrThrow({ where: { runId: run.id } });
    await db.hourlyPayLine.create({ data: { organizationId: demo.client.id, runId: run.id, recordId: record.id, employeeId: record.employeeId, structureCode: "X", dayClass: "WEEKDAY", minutes: 60, rate: "1000", amount: "1000", entryIds: [] } });
    // explained and signed off first, then reviewed (a client onboarded by the bureau requires review (founder decision, 2026-12-10)): the legal-review gate is what stops the submission
    await readyToSubmit(run.id);
    await reviewRun(demo.reviewer, run.id, { comments: "Findings from the calculation are open and accepted for this test." });
    await expect(submitForApproval(demo.founder, run.id)).rejects.toThrow(/legal review/i);
    const log = await db.auditLog.findMany({ where: { organizationId: demo.client.id, action: "PAYROLL_BLOCKED_UNAPPROVED_POLICY" } });
    expect(log).toHaveLength(1);
    expect(JSON.stringify(log[0].newValue)).toContain("P1");
    expect((await db.payrollRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("REVIEWED"); // refused, so it stays where it was
    // the bureau's register records P1 to P5 as approved as built: the same payroll can now be submitted
    await recordAll();
    await submitForApproval(demo.founder, run.id);
    expect((await db.payrollRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("PENDING_APPROVAL");
  });
});
