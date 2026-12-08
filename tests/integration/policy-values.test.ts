import { describe, expect, it } from "vitest";
import type { Ctx } from "@/lib/auth/context";
import { db } from "@/lib/db";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import type { ApprovedValues } from "@/lib/policy-values";
import type { PolicyRef } from "@/lib/policy-register";
import { DEFAULT_SICK_DAYS_PER_YEAR } from "@/lib/sick-leave";
import { setHourlyPayEnabled } from "@/server/services/hourly-pay";
import { decideActivation, requestActivation, setProductionFlag } from "@/server/services/policy-activation";
import { enforcePolicyGate, payrollPolicyFindings } from "@/server/services/policy-gate";
import { getPolicy, grantPolicyCapability, listPolicyRegister, recordPolicyReview } from "@/server/services/policy-register";
import { configuredValuesFor } from "@/server/services/policy-values";
import { createStructure } from "@/server/services/structures";
import { isolatedOrg, uid } from "../helpers";

/**
 * Legal governance, PIECE G3 (docs/plans/legal-governance-plan.md; the founder's choices of 2026-12-03): a review records the VALUES it approved (the recorder confirms them from the adviser's advice), the gate and the register compare them with what the company has
 * configured, and a setting changed afterwards re-opens the review. Contract rates with their own leave percentage are compared too. Nothing here says a value is legally right: it says whether the configured value is the one a review recorded.
 * Every company, person, adviser and figure is invented.
 */
const d = (s: string) => new Date(`${s}T00:00:00Z`);

async function world() {
  const t = await isolatedOrg();
  const founder = t.ctx("SUPER_ADMIN", null, 1);
  const admin = t.ctx("COMPANY_ADMIN", null, 2);
  const auditor = t.ctx("AUDITOR", null, 6);
  const person = async (role: Ctx["role"], name: string) => {
    const u = await db.user.create({ data: { organizationId: t.org.id, email: `${uid()}@values.test`, name, passwordHash: "x", role } });
    return { user: u, ctx: { userId: u.id, orgId: t.org.id, role, name, email: u.email, employeeId: null } as Ctx };
  };
  const reviewer = await person("AUDITOR", "Entered Advice");
  await grantPolicyCapability(founder, reviewer.user.id, { capability: "RECORD_REVIEW", reason: "To record the adviser's advice" });
  // the company's payroll rule (every setting at its default: 2.5% on Basic, gross-earnings averaging over 3 months, all kinds of day, a 33.33% cap) and leave policy (5 sick days, a 12-month wait)
  const rule = await db.payrollRule.create({ data: { organizationId: t.org.id, version: "2026.1", effectiveFrom: d("2026-01-01") } });
  await db.leavePolicy.create({ data: { organizationId: t.org.id } });
  const review = (outcome: "APPROVED_AS_BUILT" | "APPROVED_WITH_AMENDMENTS" | "CONFLICT", approvedValues?: Record<string, unknown>) => ({
    outcome,
    reviewerName: "A. Adviser",
    reviewerFirm: "Example Advisers LLP",
    reviewerCapacity: "Employment law adviser",
    submittedOn: "2026-11-30",
    reviewedOn: "2026-12-01",
    approvedWording: outcome === "CONFLICT" ? "" : "The approved wording.",
    requiredAmendments: outcome === "APPROVED_AS_BUILT" ? "" : "Amend as advised.",
    evidence: [{ title: "Advice letter", reference: "Letter of 1 December 2026, ref EX-1" }],
    approvedValues,
  });
  /** The adviser approves what the company has configured today (the recorder confirms the pre-filled values). */
  const approveAsConfigured = async (refs: PolicyRef[], outcome: "APPROVED_AS_BUILT" | "APPROVED_WITH_AMENDMENTS" = "APPROVED_AS_BUILT") => {
    for (const ref of refs) {
      const values = await configuredValuesFor(ref, t.org.id);
      await recordPolicyReview(reviewer.ctx, ref, review(outcome, Object.keys(values).length ? (values as ApprovedValues) : undefined));
    }
  };
  const audit = (action: string) => db.auditLog.findMany({ where: { organizationId: t.org.id, action } });
  const row = async (ref: PolicyRef) => (await listPolicyRegister(auditor)).policies.find((p) => p.ref === ref)!;
  const newRule = (version: string, from: string, over: Record<string, unknown> = {}) => db.payrollRule.create({ data: { organizationId: t.org.id, version, effectiveFrom: d(from), ...over } });
  return { t, founder, admin, auditor, person, reviewer, rule, review, approveAsConfigured, audit, row, newRule };
}

describe("recording a review with the values it approved", () => {
  it("keeps the values, normalised, with the review; the audit log notes only that values were recorded", async () => {
    const w = await world();
    const r = await recordPolicyReview(w.reviewer.ctx, "P2", w.review("APPROVED_AS_BUILT", { hourlyLeavePct: "2.50", hourlyLeaveBasis: "BASIC" }));
    expect(r.approvedValues).toEqual({ hourlyLeavePct: 2.5, hourlyLeaveBasis: "BASIC" });
    const log = await w.audit("POLICY_REVIEW_RECORDED");
    expect(log).toHaveLength(1);
    expect(JSON.stringify(log[0].newValue)).toContain("hasApprovedValues");
    expect(JSON.stringify(log[0].newValue)).not.toContain("BASIC");
  });

  it("refuses an approving review for a policy that is a setting when a value is missing or wrong, and stores nothing", async () => {
    const w = await world();
    const before = await db.policyReview.count({ where: { organizationId: w.t.org.id } });
    await expect(recordPolicyReview(w.reviewer.ctx, "P2", w.review("APPROVED_AS_BUILT"))).rejects.toThrow(/Leave pay percentage/);
    await expect(recordPolicyReview(w.reviewer.ctx, "P2", w.review("APPROVED_AS_BUILT", { hourlyLeavePct: 2.5 }))).rejects.toThrow(/Leave pay basis/);
    await expect(recordPolicyReview(w.reviewer.ctx, "P1", w.review("APPROVED_WITH_AMENDMENTS", { sickDaysPerYear: -2 }))).rejects.toThrow(/Paid sick days a year/);
    expect(await db.policyReview.count({ where: { organizationId: w.t.org.id } })).toBe(before);
  });

  it("takes no values for P5 or P7 (no setting) and none with a conflict, and needs none for them", async () => {
    const w = await world();
    await recordPolicyReview(w.reviewer.ctx, "P5", w.review("APPROVED_AS_BUILT"));
    await expect(recordPolicyReview(w.reviewer.ctx, "P7", w.review("APPROVED_AS_BUILT", { x: 1 }))).rejects.toThrow(/no setting/);
    await expect(recordPolicyReview(w.reviewer.ctx, "P2", w.review("CONFLICT", { hourlyLeavePct: 2.5, hourlyLeaveBasis: "BASIC" }))).rejects.toThrow(/nothing was approved/);
    await recordPolicyReview(w.reviewer.ctx, "P2", w.review("CONFLICT"));
    expect((await w.row("P2")).status).toBe("CONFLICT");
  });
});

describe("the register shows the approved values against what is configured", () => {
  it("matches when the company has what was approved; a setting changed afterwards shows as a difference and leaves every review as it was", async () => {
    const w = await world();
    await w.approveAsConfigured(["P1", "P2", "P3", "P4", "P6"]);
    for (const ref of ["P1", "P2", "P3", "P4", "P6"] as const) expect((await w.row(ref)).valuesCheck.state).toBe("MATCH");
    expect((await w.row("P5")).valuesCheck.state).toBe("NO_SETTINGS");
    const reviewsBefore = await db.policyReview.findMany({ where: { organizationId: w.t.org.id }, select: { id: true, outcome: true, approvedValues: true }, orderBy: { id: "asc" } });
    await db.leavePolicy.update({ where: { organizationId: w.t.org.id }, data: { sickDaysPerYear: 8, eligibilityMonths: 6 } });
    const p1 = await w.row("P1");
    expect(p1.valuesCheck.state).toBe("DIFFERENT");
    expect(p1.valuesCheck.differences).toEqual([{ key: "sickDaysPerYear", label: "Paid sick days a year", where: "the leave policy", approved: String(DEFAULT_SICK_DAYS_PER_YEAR), actual: "8" }]);
    expect((await w.row("P4")).valuesCheck.state).toBe("DIFFERENT");
    expect(p1.status).toBe("APPROVED_AS_BUILT"); // the review itself is as it was
    expect(await db.policyReview.findMany({ where: { organizationId: w.t.org.id }, select: { id: true, outcome: true, approvedValues: true }, orderBy: { id: "asc" } })).toEqual(reviewsBefore);
  });

  it("compares every payroll rule version in force today or later, and ignores one that has ended", async () => {
    const w = await world();
    await w.approveAsConfigured(["P2"]);
    await db.payrollRule.update({ where: { id: w.rule.id }, data: { effectiveTo: d("2026-12-31") } });
    await w.newRule("2027.1", "2027-01-01", { hourlyLeavePct: 3 });
    const p2 = await w.row("P2");
    expect(p2.valuesCheck.state).toBe("DIFFERENT");
    expect(p2.valuesCheck.differences.map((x) => x.where)).toEqual([expect.stringContaining("payroll rule 2027.1")]);
    // an old version that ended before today is history, not what the company pays under
    const w2 = await world();
    await w2.approveAsConfigured(["P2"]);
    await db.payrollRule.update({ where: { id: w2.rule.id }, data: { effectiveTo: d("2026-06-30"), hourlyLeavePct: 4 } });
    await w2.newRule("2026.2", "2026-07-01");
    expect((await w2.row("P2")).valuesCheck.state).toBe("MATCH");
  });

  it("counts a contract rate's own leave percentage as a difference, and ignores one left blank or equal to the approved percentage", async () => {
    const w = await world();
    await w.approveAsConfigured(["P2"]);
    const cat = await db.employeeCategory.findFirstOrThrow({ where: { organizationId: w.t.org.id, code: "GUARD" } });
    const structure = await createStructure(w.admin, { code: `V-${uid()}`, name: "Values structure", effectiveFrom: "2026-01-01", activate: true, components: DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: [10, 14, 15, 5, 15, 20, 2.5, 5, 13.5][i], taxable: true, pensionable: c.pensionable })) });
    const client = await db.client.create({ data: { organizationId: w.t.org.id, code: `VC${uid()}`, name: "Values Client" } });
    const contract = await db.contract.create({ data: { organizationId: w.t.org.id, clientId: client.id, contractNumber: "VK-001", name: "Values guarding", startDate: d("2026-01-01") } });
    const rate = (hourlyLeavePct: string | null) => db.contractRate.create({ data: { organizationId: w.t.org.id, contractId: contract.id, categoryId: cat.id, salaryStructureId: structure.id, agreedRate: "200000", effectiveFrom: d("2026-01-01"), hourlyLeavePct } });
    const blank = await rate(null);
    expect((await w.row("P2")).valuesCheck.state).toBe("MATCH");
    await db.contractRate.update({ where: { id: blank.id }, data: { hourlyLeavePct: "2.5" } });
    expect((await w.row("P2")).valuesCheck.state).toBe("MATCH");
    await db.contractRate.update({ where: { id: blank.id }, data: { hourlyLeavePct: "5" } });
    const p2 = await w.row("P2");
    expect(p2.valuesCheck.state).toBe("DIFFERENT");
    expect(p2.valuesCheck.differences[0]).toMatchObject({ key: "hourlyLeavePct", approved: "2.5%", actual: "5%" });
    expect(p2.valuesCheck.differences[0].where).toContain("VK-001");
    // a contract rate that has ended is history
    await db.contractRate.update({ where: { id: blank.id }, data: { effectiveTo: d("2026-06-30") } });
    expect((await w.row("P2")).valuesCheck.state).toBe("MATCH");
  });

  it("gives the recorder the configured values to confirm, and the policy page the values and the form fields", async () => {
    const w = await world();
    const p = await getPolicy(w.auditor, "P3");
    expect(p.fields.map((f) => f.key)).toEqual(["hourlyAverageBasis", "hourlyAverageMonths", "hourlyAverageWeekday", "hourlyAverageWeekend", "hourlyAverageHoliday"]);
    expect(p.suggested).toEqual({ hourlyAverageBasis: "GROSS_EARNINGS", hourlyAverageMonths: 3, hourlyAverageWeekday: true, hourlyAverageWeekend: true, hourlyAverageHoliday: true });
    expect(p.valuesCheck.state).toBe("MISSING"); // nothing approved yet
    expect((await getPolicy(w.auditor, "P5")).fields).toEqual([]);
  });
});

describe("the gate compares the values (piece G3)", () => {
  const refs: PolicyRef[] = ["P1", "P2", "P3", "P4", "P5"];

  it("opens for 'approved with amendments' when the configured values are the amended ones, and for approved as built with matching values", async () => {
    const w = await world();
    await setProductionFlag(w.founder, true, "Live from January");
    await w.approveAsConfigured(["P1", "P3", "P4", "P5"]);
    // the adviser amended the leave pay percentage to 3%, and the company's rule says 3%
    await db.payrollRule.update({ where: { id: w.rule.id }, data: { hourlyLeavePct: 3 } });
    await recordPolicyReview(w.reviewer.ctx, "P2", w.review("APPROVED_WITH_AMENDMENTS", { hourlyLeavePct: 3, hourlyLeaveBasis: "BASIC" }));
    expect((await requestActivation(w.admin, "HOURLY_PAY_ON", "To start")).status).toBe("REQUESTED");
  });

  it("refuses 'approved with amendments' while the company still has the old value, naming what differs", async () => {
    const w = await world();
    await setProductionFlag(w.founder, true, "Live from January");
    await w.approveAsConfigured(["P1", "P3", "P4", "P5"]);
    await recordPolicyReview(w.reviewer.ctx, "P2", w.review("APPROVED_WITH_AMENDMENTS", { hourlyLeavePct: 3, hourlyLeaveBasis: "BASIC" }));
    await expect(requestActivation(w.admin, "HOURLY_PAY_ON", "To start")).rejects.toThrow(/P2.*Leave pay percentage is 2\.5% in payroll rule 2026\.1 \(approved: 3%\)/s);
    const kept = await db.policyActivation.findFirstOrThrow({ where: { organizationId: w.t.org.id } });
    expect(kept.status).toBe("REFUSED");
    expect(JSON.stringify(kept.gateAtRequest)).toContain("DIFFERENT");
  });

  it("refuses 'approved with amendments' for a policy with no setting (P5): the amendment needs its own plan", async () => {
    const w = await world();
    await setProductionFlag(w.founder, true, "Live from January");
    await w.approveAsConfigured(["P1", "P2", "P3", "P4"]);
    await recordPolicyReview(w.reviewer.ctx, "P5", w.review("APPROVED_WITH_AMENDMENTS"));
    await expect(requestActivation(w.admin, "HOURLY_PAY_ON", "To start")).rejects.toThrow(/P5.*no setting can carry/s);
  });

  it("does not let an approving review that recorded no values open the gate (a record made before values were kept)", async () => {
    const w = await world();
    await setProductionFlag(w.founder, true, "Live from January");
    await w.approveAsConfigured(["P1", "P3", "P4", "P5"]);
    const p2 = await db.payrollPolicy.findFirstOrThrow({ where: { organizationId: w.t.org.id, ref: "P2" } });
    await db.policyReview.create({ data: { organizationId: w.t.org.id, policyId: p2.id, outcome: "APPROVED_AS_BUILT", reviewerName: "A. Adviser", reviewerFirm: "Example Advisers LLP", reviewerCapacity: "Adviser", submittedOn: d("2026-11-30"), reviewedOn: d("2026-12-01"), approvedWording: "Old wording." } });
    await expect(requestActivation(w.admin, "HOURLY_PAY_ON", "To start")).rejects.toThrow(/P2.*without the approved values/s);
  });

  it("a setting changed after the review re-opens it: a new request is refused, a waiting request is refused when it is approved, and nothing is switched on", async () => {
    const w = await world();
    await setProductionFlag(w.founder, true, "Live from January");
    await w.approveAsConfigured(refs);
    const approver = await w.person("PAYROLL_ADMIN", "Approver");
    await grantPolicyCapability(w.founder, approver.user.id, { capability: "APPROVE_ACTIVATION", reason: "To approve activations" });
    const waiting = await requestActivation(w.admin, "HOURLY_PAY_ON", "To start");
    // someone saves a new rule version with a different percentage before the approval
    await w.newRule("2027.1", "2027-01-01", { hourlyLeavePct: 3 });
    await expect(decideActivation(approver.ctx, waiting.id, "APPROVE", "Approving")).rejects.toThrow(/P2.*no longer matches the values approved/s);
    const row = await db.policyActivation.findUniqueOrThrow({ where: { id: waiting.id } });
    expect(row.status).toBe("REFUSED");
    expect(JSON.stringify(row.gateAtDecision)).toContain("DIFFERENT");
    expect((await db.hourlyPaySetting.findFirst({ where: { organizationId: w.t.org.id } }))?.enabled ?? false).toBe(false);
    await expect(requestActivation(w.admin, "HOURLY_PAY_ON", "Asking again")).rejects.toThrow(/P2/);
  });

  it("a payroll that pays hourly pay says so, and is refused at submit, approve and lock, when a setting no longer matches the approved values; putting the value back clears it", async () => {
    const w = await world();
    await w.approveAsConfigured(refs);
    await setHourlyPayEnabled(w.admin, true);
    await setProductionFlag(w.founder, true, "Live from January");
    const use = { hourlyInUse: true, recoveryInUse: false };
    expect(await payrollPolicyFindings(w.t.org.id, use)).toEqual([]);
    await db.leavePolicy.update({ where: { organizationId: w.t.org.id }, data: { sickDaysPerYear: 8 } });
    const f = await payrollPolicyFindings(w.t.org.id, use);
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain("Paid sick days a year is 8 in the leave policy");
    for (const step of ["submit", "approve", "lock"] as const) await expect(enforcePolicyGate(w.admin, step, use)).rejects.toThrow(/legal review/);
    // a payroll that pays no hourly pay is still never stopped
    await expect(enforcePolicyGate(w.admin, "approve", { hourlyInUse: false, recoveryInUse: false })).resolves.toBeUndefined();
    await db.leavePolicy.update({ where: { organizationId: w.t.org.id }, data: { sickDaysPerYear: DEFAULT_SICK_DAYS_PER_YEAR } });
    expect(await payrollPolicyFindings(w.t.org.id, use)).toEqual([]);
  });
});

describe("a bureau's register, a client's settings", () => {
  it("compares the values the bureau's review approved with each client's own settings", async () => {
    const bureau = await world();
    const client = await world();
    const other = await world();
    await db.organization.update({ where: { id: bureau.t.org.id }, data: { isBureau: true } });
    await db.organization.update({ where: { id: client.t.org.id }, data: { bureauOrganizationId: bureau.t.org.id } });
    await db.organization.update({ where: { id: other.t.org.id }, data: { bureauOrganizationId: bureau.t.org.id } });
    await bureau.approveAsConfigured(["P2"]); // the bureau's review approves 2.5% on Basic
    expect((await client.row("P2")).valuesCheck.state).toBe("MATCH");
    await db.payrollRule.update({ where: { id: other.rule.id }, data: { hourlyLeavePct: 3.5 } });
    expect((await other.row("P2")).valuesCheck.state).toBe("DIFFERENT");
    expect((await client.row("P2")).valuesCheck.state).toBe("MATCH");
  });
});
