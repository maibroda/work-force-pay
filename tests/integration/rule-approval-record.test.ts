import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { enableBureau } from "@/server/services/bureau";
import { createEmployee } from "@/server/services/employees";
import { proposeRelease, publishRelease, verifyRelease } from "@/server/services/rule-library";
import { copyStatutoryRules, createPayrollRule } from "@/server/services/statutory";
import { enforceVerifiedRules, ruleReviewStatuses } from "@/server/services/statutory-verification";
import { isolatedOrg, uid } from "../helpers";

/**
 * docs/plans/rule-approval-record.md: the NHF rate is signed by HR and Finance like the other statutory rules, and every rule version has an approval
 * record (source, jurisdiction, employee category, status, who signed and when). Invented data only.
 */
const AWAITING = "Awaiting Professional Review";
const JURISDICTION = "Invented jurisdiction";
const CATEGORY = "Invented employee category";

type Staff = { founder: Ctx; officer: Ctx; reviewer: Ctx; hr: Ctx };
type Company = Awaited<ReturnType<typeof company>>;

/** A bureau's own company marked as production, so the payroll gate applies to it. The minimum wage is switched off to keep the set-up to the rules under test. */
async function company() {
  const t = await isolatedOrg();
  const staff: Staff = { founder: t.ctx("COMPANY_ADMIN"), officer: t.ctx("PAYROLL_ADMIN"), reviewer: t.ctx("FINANCE"), hr: t.ctx("HR_ADMIN") };
  for (const c of Object.values(staff)) await db.user.create({ data: { id: c.userId, organizationId: t.org.id, email: c.email, name: c.name, role: c.role, passwordHash: "x" } });
  const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
  await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
  await enableBureau(staff.founder);
  await db.organization.update({ where: { id: t.org.id }, data: { isProduction: true, minimumWageApplies: false } });
  return { t, staff };
}

const contributor = (c: Company) => createEmployee(c.staff.hr, { firstName: "Nhf", lastName: `Choice${uid()}`, employmentDate: "2026-01-01", categoryId: c.t.guardId, nhfContributes: true });

const propose = (by: Ctx, kind: string, ruleId: string, extra: Record<string, unknown> = { jurisdiction: JURISDICTION, category: CATEGORY }) =>
  proposeRelease(by, { kind, ruleId, summary: "Invented change for a test", source: "Invented source for a test", ...extra } as never);

async function signByBoth(staff: Staff, releaseId: string) {
  await verifyRelease(staff.hr, releaseId, "Checked for the test");
  await verifyRelease(staff.reviewer, releaseId, "Agrees, for the test");
}

const latestPayrollRule = (orgId: string) => db.payrollRule.findFirstOrThrow({ where: { organizationId: orgId }, orderBy: { effectiveFrom: "desc" } });

async function signNhf(c: Company) {
  const release = await propose(c.staff.officer, "NHF", (await latestPayrollRule(c.t.org.id)).id);
  await signByBoth(c.staff, release.id);
  return release;
}

async function signOthers(c: Company) {
  const where = { organizationId: c.t.org.id };
  const rules = [["TAX", await db.taxRule.findFirstOrThrow({ where })], ["PENSION", await db.pensionRule.findFirstOrThrow({ where })], ["EMPLOYER_COST", await db.employerCostRule.findFirstOrThrow({ where })]] as const;
  for (const [kind, rule] of rules) await signByBoth(c.staff, (await propose(c.staff.officer, kind, rule.id)).id);
}

const gate = (c: Company) => enforceVerifiedRules(c.staff.officer, new Date(), "calculate");

interface Recorded {
  source: string;
  jurisdiction: string | null;
  category: string | null;
  status: string;
  proposedBy: string;
  reviewers: Array<{ slot: "HR" | "FINANCE"; name: string; at: Date }>;
}
const rowsOf = async (by: Ctx, kind: string) => (await ruleReviewStatuses(by)).filter((r) => r.kind === kind) as unknown as Array<{ id: string; verified: boolean; label: string; record?: Recorded | null }>;

describe("the NHF rate and the payroll gate", () => {
  it("stops payroll while the rate is unsigned and someone has chosen to contribute, and logs why", async () => {
    const c = await company();
    await signOthers(c);
    await contributor(c);
    await expect(gate(c)).rejects.toThrow(/NHF/);
    const log = await db.auditLog.findFirstOrThrow({ where: { organizationId: c.t.org.id, action: "PAYROLL_BLOCKED_UNVERIFIED_RULES" } });
    expect(JSON.stringify(log.newValue)).toContain("NHF");
  }, 300_000);

  it("lets payroll through once HR and Finance have signed the rate, and shows it as Verified", async () => {
    const c = await company();
    await signOthers(c);
    await contributor(c);
    await signNhf(c);
    await expect(gate(c)).resolves.toBeUndefined();
    const [nhf] = await rowsOf(c.staff.founder, "NHF_RATE");
    expect(nhf).toMatchObject({ verified: true, label: "Verified" });
  }, 300_000);

  // guard: true before the change too, and must stay true
  it("does not ask for NHF when nobody has chosen to contribute", async () => {
    const c = await company();
    await signOthers(c);
    await expect(gate(c)).resolves.toBeUndefined();
  }, 300_000);

  // guard: true before the change too, and must stay true
  it("does not ask for NHF when the rate in force is zero", async () => {
    const c = await company();
    await signOthers(c);
    await contributor(c);
    await db.payrollRule.updateMany({ where: { organizationId: c.t.org.id }, data: { nhfEmployeeRatePct: 0 } });
    await expect(gate(c)).resolves.toBeUndefined();
  }, 300_000);

  it("stops payroll again when the rate is changed after it was signed", async () => {
    const c = await company();
    await signOthers(c);
    await contributor(c);
    await signNhf(c);
    await db.payrollRule.updateMany({ where: { organizationId: c.t.org.id }, data: { nhfEmployeeRatePct: 3 } });
    await expect(gate(c)).rejects.toThrow(/NHF/);
  }, 300_000);

  it("keeps the signature when a new payroll rule version holds the same rate", async () => {
    const c = await company();
    await signOthers(c);
    await contributor(c);
    await signNhf(c);
    const old = await latestPayrollRule(c.t.org.id);
    await createPayrollRule(c.staff.founder, {
      version: `T-${uid()}`, prorationBasis: old.prorationBasis, defaultOperativeSharePct: 70, standardHoursPerDay: 12, overtimeMultiplier: 1.5,
      maxOvertimeHoursPerMonth: 60, maxDeductionPctOfGross: 33.33, backOfficeChargePct: 15, nhfEmployeeRatePct: Number(old.nhfEmployeeRatePct), effectiveFrom: "2027-01-01",
    } as never);
    await expect(enforceVerifiedRules(c.staff.officer, new Date("2027-02-28T00:00:00Z"), "calculate")).resolves.toBeUndefined();
  }, 300_000);

  it("is not satisfied by another bureau's signature of the same rate", async () => {
    const mine = await company();
    const theirs = await company();
    await signNhf(theirs);
    await signOthers(mine);
    await contributor(mine);
    await expect(gate(mine)).rejects.toThrow(/NHF/);
  }, 300_000);

  it("is signed only: publishing it to clients is refused, so no client's payroll rule is overwritten", async () => {
    const c = await company();
    const release = await signNhf(c);
    await expect(publishRelease(c.staff.officer, release.id)).rejects.toThrow(/NHF/);
  }, 300_000);
});

describe("the approval record on each rule version", () => {
  it("holds source, jurisdiction, category, status, who proposed it and who signed with the date", async () => {
    const c = await company();
    await signOthers(c);
    const [pension] = await rowsOf(c.staff.founder, "PENSION");
    expect(pension.record).toMatchObject({ source: "Invented source for a test", jurisdiction: JURISDICTION, category: CATEGORY, status: "VERIFIED", proposedBy: c.staff.officer.name });
    expect(pension.record!.reviewers.map((r) => r.slot).sort()).toEqual(["FINANCE", "HR"]);
    expect(pension.record!.reviewers.every((r) => r.name.length > 0 && r.at instanceof Date)).toBe(true);
  }, 300_000);

  it("refuses a new proposal that does not say the jurisdiction and the employee category", async () => {
    const c = await company();
    const rule = await db.pensionRule.findFirstOrThrow({ where: { organizationId: c.t.org.id } });
    await expect(propose(c.staff.officer, "PENSION", rule.id, {})).rejects.toThrow(/jurisdiction/i);
    await expect(propose(c.staff.officer, "PENSION", rule.id, { jurisdiction: JURISDICTION })).rejects.toThrow(/category/i);
  }, 120_000);

  it("shows an older release with no jurisdiction or category as not recorded, never filled in", async () => {
    const c = await company();
    const release = await propose(c.staff.officer, "PENSION", (await db.pensionRule.findFirstOrThrow({ where: { organizationId: c.t.org.id } })).id);
    await db.$executeRawUnsafe(`UPDATE "RuleRelease" SET "jurisdiction" = NULL, "category" = NULL WHERE "id" = $1`, release.id);
    const [pension] = await rowsOf(c.staff.founder, "PENSION");
    expect(pension.record).toMatchObject({ jurisdiction: null, category: null, status: "PROPOSED", reviewers: [] });
    expect(pension.label).toBe(AWAITING);
  }, 120_000);

  it("is empty for a rule nobody has put forward", async () => {
    const c = await company();
    const [pension] = await rowsOf(c.staff.founder, "PENSION");
    expect(pension.record).toBeNull();
  }, 120_000);
});
