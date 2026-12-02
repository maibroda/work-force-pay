/**
 * Legal governance, PIECE G2: what a REAL payroll does for a production client when a switch that is on stands on a policy that is not approved as built. It is the defence in depth behind the activation gate
 * (a company switched on before the gate existed, or whose review turned into a conflict afterwards). The payroll says so as a CRITICAL finding, and REFUSES to be submitted, approved or locked, with no override. It changes no setting and no pay figure.
 * The bureau, the client and every person are invented.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { enableBureau, onboardClient } from "@/server/services/bureau";
import { createPeriod, runPayroll, submitForApproval } from "@/server/services/payroll";
import { explainIssue, signOffReconciliation } from "@/server/services/payroll-controls";
import { copyStatutoryRules } from "@/server/services/statutory";
import { grantPolicyCapability, recordPolicyReview } from "@/server/services/policy-register";
import { buildDemoClient, DEMO_MONTH, finishDemoMonth, verifyBureauRules } from "../../prisma/demo-client";
import { isolatedOrg, uid } from "../helpers";

async function person(orgId: string, role: Ctx["role"], label: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@gatepay.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

let bureauId: string;
let demo: Awaited<ReturnType<typeof buildDemoClient>>;
let nov: { id: string };
let novRun: { id: string };
let recorder: Ctx;

const recordAll = async () => {
  for (const ref of ["P1", "P2", "P3", "P4", "P5"] as const)
    await recordPolicyReview(recorder, ref, {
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
};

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
  void onboardClient;
  void verifyBureauRules;
  demo = await buildDemoClient(staff, { name: `Policy Gate Facilities ${uid()}`, code: `PG${uid()}${uid()}` });
  await finishDemoMonth(demo);
  nov = await createPeriod(demo.founder, DEMO_MONTH.year, 11);
  // the founder (super administrator) of the bureau grants the right to record a review to a named person
  const superAdmin = await person(bureauId, "SUPER_ADMIN", "superadmin");
  recorder = await person(bureauId, "AUDITOR", "recorder");
  await grantPolicyCapability(superAdmin, recorder.userId, { capability: "RECORD_REVIEW", reason: "To record the adviser's advice" });
}, 300_000);

describe("a production client with hourly pay on and the legal reviews outstanding", () => {
  it("is calculated with a CRITICAL finding that names the policies, and no setting or pay figure is touched", async () => {
    await db.hourlyPaySetting.create({ data: { organizationId: demo.client.id, enabled: true, changedBy: "before the gate", changedByUserId: "x" } });
    novRun = await runPayroll(demo.founder, nov.id);
    const findings = await db.payrollValidationIssue.findMany({ where: { runId: novRun.id, code: "POLICY_NOT_APPROVED" } });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ severity: "CRITICAL", category: "COMPLIANCE", overridden: false });
    expect(findings[0].message).toContain("P1");
    expect((await db.hourlyPaySetting.findUniqueOrThrow({ where: { organizationId: demo.client.id } })).enabled).toBe(true);
  });

  it("refuses to be submitted, even after the findings are explained, and writes the refusal to the audit log", async () => {
    const need = await db.payrollValidationIssue.findMany({ where: { runId: novRun.id, requiresExplanation: true } });
    for (const f of need) await explainIssue(demo.founder, f.id, "The October joiners now work a whole month");
    await signOffReconciliation(demo.founder, novRun.id, "Same staff as October; two joiners now full-month");
    await expect(submitForApproval(demo.founder, novRun.id)).rejects.toThrow(/legal review/i);
    const log = await db.auditLog.findMany({ where: { organizationId: demo.client.id, action: "PAYROLL_BLOCKED_UNAPPROVED_POLICY" } });
    expect(log.length).toBeGreaterThanOrEqual(1);
    expect((await db.payrollRun.findUniqueOrThrow({ where: { id: novRun.id } })).status).toBe("CALCULATED");
  });

  it("is submitted once the bureau's register records P1 to P5 as approved as built and the payroll is calculated again", async () => {
    await recordAll();
    novRun = await runPayroll(demo.founder, nov.id);
    expect(await db.payrollValidationIssue.count({ where: { runId: novRun.id, code: "POLICY_NOT_APPROVED" } })).toBe(0);
    const need = await db.payrollValidationIssue.findMany({ where: { runId: novRun.id, requiresExplanation: true } });
    for (const f of need) await explainIssue(demo.founder, f.id, "The October joiners now work a whole month");
    await signOffReconciliation(demo.founder, novRun.id, "Same staff as October; two joiners now full-month");
    await submitForApproval(demo.founder, novRun.id);
    expect((await db.payrollRun.findUniqueOrThrow({ where: { id: novRun.id } })).status).toBe("PENDING_APPROVAL");
  });
});
