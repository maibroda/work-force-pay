/**
 * Bulk onboarding 3b, slice 1b-C (docs/plans/minimum-wage-gate-1b-c.md): the payroll gate asks for the statutory minimum wage (the pay floor) for every production client it applies to.
 * Rule 3: a required setting that is not exactly what HR and Finance signed stops the payroll, at all five steps, with an audit entry and no override. Only the two-person switch-off
 * (a different Company Administrator, or a named approver, approves it) removes the requirement. Every company, person and figure is invented, except that the provisional 70,000 a month
 * from 19 July 2024 is the founder's own figure and is NOT verified by any adviser.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { addDays, iso } from "@/lib/dates";
import type { MinimumWageRuleInput } from "@/lib/minimum-wage";
import { enableBureau, onboardClient } from "@/server/services/bureau";
import { createPeriod, runPayroll } from "@/server/services/payroll";
import { createMinimumWageRule, proposeRelease, publishRelease, verifyRelease } from "@/server/services/rule-library";
import { minimumWageStatus } from "@/server/services/minimum-wage-status";
import { decideMinimumWageChange, requestMinimumWageOff, switchMinimumWageOn } from "@/server/services/minimum-wage-setting";
import { grantMinimumWageApprover } from "@/server/services/minimum-wage-approver";
import { copyStatutoryRules } from "@/server/services/statutory";
import { enforceVerifiedRules, statutoryStatus, statutoryVerification, type VerificationStep } from "@/server/services/statutory-verification";
import { verifyBureauRules } from "../../prisma/demo-client";
import { isolatedOrg, uid } from "../helpers";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const STEPS: VerificationStep[] = ["calculate", "supplementary", "submit", "approve", "lock"];
const WHY = "Company has fewer than 25 workers; the adviser confirmed in writing that the requirement does not apply."; // invented

async function person(orgId: string, role: Ctx["role"], label: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@mwgate.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}
type Staff = { founder: Ctx; officer: Ctx; reviewer: Ctx; hr: Ctx };

/** A bureau whose own PAYE, pension and employer tables are copied from the demo security company's, with the people who enter, propose and sign. */
async function newBureau(): Promise<{ bureauId: string; staff: Staff }> {
  const t = await isolatedOrg();
  const staff: Staff = {
    founder: await person(t.org.id, "COMPANY_ADMIN", "founder"),
    officer: await person(t.org.id, "PAYROLL_ADMIN", "officer"),
    reviewer: await person(t.org.id, "FINANCE", "reviewer"),
    hr: await person(t.org.id, "HR_ADMIN", "hr"),
  };
  await enableBureau(staff.founder);
  const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
  await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
  // if the demo company ever holds a minimum wage it is copied with the other tables; these scenarios start from a bureau that holds none, and enter it through the library
  await db.minimumWageRule.deleteMany({ where: { organizationId: t.org.id } });
  return { bureauId: t.org.id, staff };
}
async function onboard(staff: Staff, name: string) {
  const { client } = await onboardClient(staff.founder, { name: `${name} ${uid()}`, code: `MG${uid()}`, package: "PAYROLL_COMPLIANCE", startDate: "2026-10-01", termMonths: 12, perEmployeeRate: 2500, monthlyMinimum: 50000, onboardingFee: 0 } as never);
  return client;
}
const asClient = (c: Ctx, clientId: string, bureauId: string): Ctx => ({ ...c, orgId: clientId, homeOrgId: bureauId });
const setEngagement = (clientId: string, status: "ONBOARDING" | "ACTIVE") => db.clientEngagement.update({ where: { clientOrganizationId: clientId }, data: { status } });

const floor = (over: Partial<MinimumWageRuleInput> = {}): MinimumWageRuleInput => ({
  version: "2024.1", effectiveFrom: "2024-07-19", jurisdiction: "Federal Republic of Nigeria", monthlyAmount: "70000", stateAmounts: [], countedComponents: [], componentsConfirmed: true, categories: [], exemptionsNote: "", ...over,
});
const enterFloor = (staff: Staff, over?: Partial<MinimumWageRuleInput>) => createMinimumWageRule(staff.officer, floor(over));
const proposeFloor = (staff: Staff, ruleId: string) =>
  proposeRelease(staff.officer, { kind: "MINIMUM_WAGE", ruleId, summary: "Provisional national figure, demo data", jurisdiction: "Test jurisdiction", category: "All employees", source: "Demo data: synthetic sign-off, not a real verification" });
const signAs = (who: Ctx, releaseId: string) => verifyRelease(who, releaseId, "Checked against the circular (demo data)");

/** What the gate says about the minimum wage for a client on a date (undefined when the requirement is not asked for). */
async function gateVerdict(clientId: string, date = "2026-10-31") {
  const v = await statutoryVerification(db, clientId, d(date));
  return { v, mw: v.verdicts.find((x) => x.kind === "MINIMUM_WAGE") };
}
const blockedLog = (clientId: string) => db.auditLog.findMany({ where: { organizationId: clientId, action: "PAYROLL_BLOCKED_UNVERIFIED_RULES" }, orderBy: { createdAt: "asc" } });

// ───────────────────────────── A production client, one step of the library at a time ─────────────────────────────

describe("the gate asks for the minimum wage, at every stage of its verification", () => {
  let bureauId: string;
  let staff: Staff;
  let early: { id: string }; // onboarded before the minimum wage was entered: holds no minimum wage rule until one is published
  let client: { id: string }; // onboarded after: starts with a copy that has not been through the library
  let ctx: Ctx;
  let ruleId: string;
  let releaseId: string;

  beforeAll(async () => {
    ({ bureauId, staff } = await newBureau());
    early = await onboard(staff, "Early Ltd");
    await verifyBureauRules(staff, bureauId, "2026-10-31", { minimumWage: false }); // PAYE, pension and employer cost verified and published; the minimum wage is the only open item
    ruleId = (await enterFloor(staff)).id;
    client = await onboard(staff, "Floor Ltd");
    await setEngagement(early.id, "ACTIVE");
    await setEngagement(client.id, "ACTIVE");
    ctx = asClient(staff.founder, client.id, bureauId);
  }, 300_000);

  /** The company page and the gate must say the same thing about the same data: one implementation. */
  async function agree(clientId: string, date = "2026-10-31") {
    const page = await minimumWageStatus(asClient(staff.founder, clientId, bureauId), date);
    const { mw } = await gateVerdict(clientId, date);
    // the page shows no verdict when the company holds no rule at all (it says so in words); the gate must then stop with the same "none in force" reason
    if (!page.verdict) {
      expect(mw).toMatchObject({ verified: false, reason: expect.stringMatching(/no statutory minimum wage \(pay floor\) rule in force/i) });
      return;
    }
    expect({ verified: mw!.verified, reason: mw!.reason }).toEqual({ verified: page.verdict.verified, reason: page.verdict.reason });
  }

  it("a client whose minimum wage never went through the library is stopped at all five steps, and told how to fix it", async () => {
    const { v, mw } = await gateVerdict(client.id);
    expect(v.gated).toBe(true);
    expect(v.verdicts.map((x) => x.kind)).toEqual(["TAX", "PENSION", "EMPLOYER_COST", "MINIMUM_WAGE"]);
    expect(mw).toMatchObject({ verified: false });
    expect(mw!.reason).toMatch(/never put through verification/i);
    await agree(client.id);
    for (const step of STEPS) await expect(enforceVerifiedRules(ctx, d("2026-10-31"), step), step).rejects.toThrow(/minimum wage \(pay floor\).*never put through verification/is);
    // the message also says the requirement can be switched off, with a second person's approval
    await expect(enforceVerifiedRules(ctx, d("2026-10-31"), "calculate")).rejects.toThrow(/switched off on the Minimum wage page.*second person/is);
  });

  it("writes each of those blocks to the audit log, naming the minimum wage and why", async () => {
    const log = await blockedLog(client.id);
    expect(log.length).toBeGreaterThanOrEqual(5);
    const first = log[0].newValue as { step: string; rules: Array<{ kind: string; label: string; reason: string }> };
    expect(first.rules).toEqual([expect.objectContaining({ kind: "MINIMUM_WAGE", reason: expect.stringMatching(/never put through/i) })]);
    expect(new Set(log.map((l) => (l.newValue as { step: string }).step))).toEqual(new Set(STEPS));
    expect(log.every((l) => l.userId)).toBe(true);
  });

  it("stops calculating a month, and no run is created", async () => {
    const period = await createPeriod(ctx, 2026, 11);
    await expect(runPayroll(ctx, period.id)).rejects.toThrow(/can't be calculated.*minimum wage \(pay floor\)/is);
    expect(await db.payrollRun.count({ where: { periodId: period.id } })).toBe(0);
    expect((await statutoryStatus(ctx, period.id)).unverified.map((x) => x.kind)).toEqual(["MINIMUM_WAGE"]);
  });

  it("a client still being onboarded is not stopped, but is told which rule is unverified", async () => {
    await setEngagement(client.id, "ONBOARDING");
    try {
      const { v } = await gateVerdict(client.id);
      expect(v.gated).toBe(false);
      expect(v.unverified.map((x) => x.kind)).toEqual(["MINIMUM_WAGE"]);
      await expect(enforceVerifiedRules(ctx, d("2026-10-31"), "calculate")).resolves.toBeUndefined();
    } finally {
      await setEngagement(client.id, "ACTIVE");
    }
  });

  it("no minimum wage rule in force at all is a stop", async () => {
    const { v, mw } = await gateVerdict(early.id);
    expect(v.gated).toBe(true);
    expect(mw!.verified).toBe(false);
    expect(mw!.reason).toMatch(/no statutory minimum wage \(pay floor\) rule in force on this date/i);
    await agree(early.id);
    await expect(enforceVerifiedRules(asClient(staff.founder, early.id, bureauId), d("2026-10-31"), "calculate")).rejects.toThrow(/no statutory minimum wage \(pay floor\) rule in force/i);
  });

  it("a month that ends before the earliest rule starts has no rule in force and is stopped (the bureau enters earlier versions from its adviser)", async () => {
    const { mw } = await gateVerdict(client.id, "2024-06-30");
    expect(mw!.reason).toMatch(/no statutory minimum wage \(pay floor\) rule in force/i);
    await expect(enforceVerifiedRules(ctx, d("2024-06-30"), "supplementary")).rejects.toThrow(/no statutory minimum wage \(pay floor\) rule in force/i);
  });

  it("proposed, then one signature: still stopped, and the page says how far it has got", async () => {
    releaseId = (await proposeFloor(staff, ruleId)).id;
    expect((await gateVerdict(client.id)).mw!.reason).toMatch(/waiting for HR and Finance \(0 of 2 signed\)/i);
    await signAs(staff.hr, releaseId);
    const { mw } = await gateVerdict(client.id);
    expect(mw).toMatchObject({ verified: false });
    expect(mw!.reason).toMatch(/\(1 of 2 signed\)/);
    await agree(client.id);
    await expect(enforceVerifiedRules(ctx, d("2026-10-31"), "lock")).rejects.toThrow(/lock.*minimum wage \(pay floor\).*1 of 2 signed/is);
  });

  it("signed by HR and Finance (not yet published): verified at every step, and who signed and when is shown", async () => {
    await signAs(staff.reviewer, releaseId);
    const { v, mw } = await gateVerdict(client.id);
    expect(mw).toMatchObject({ verified: true });
    expect(mw!.signedBy.map((x) => x.slot).sort()).toEqual(["FINANCE", "HR"]);
    expect(v.unverified).toEqual([]);
    await agree(client.id);
    for (const step of STEPS) await expect(enforceVerifiedRules(ctx, d("2026-10-31"), step), step).resolves.toBeUndefined();
  });

  it("publishing reaches the client that held no rule, and it is then verified too", async () => {
    await publishRelease(staff.officer, releaseId);
    const { v, mw } = await gateVerdict(early.id);
    expect(mw).toMatchObject({ verified: true });
    expect(v.unverified).toEqual([]);
    await agree(early.id);
  });

  it("a figure changed after signing stops it: the amount, a state amount, or the components that count", async () => {
    const copy = await db.minimumWageRule.findFirstOrThrow({ where: { organizationId: client.id } });
    const restore = async () => {
      await db.minimumWageStateAmount.deleteMany({ where: { ruleId: copy.id } });
      await db.minimumWageRule.update({ where: { id: copy.id }, data: { monthlyAmount: copy.monthlyAmount, countedComponents: copy.countedComponents } });
    };
    const stopped = async () => {
      const { mw } = await gateVerdict(client.id);
      expect(mw!.verified).toBe(false);
      expect(mw!.reason).toMatch(/changed since it was verified/i);
      await agree(client.id);
      await expect(enforceVerifiedRules(ctx, d("2026-10-31"), "approve")).rejects.toThrow(/can't be approved.*minimum wage \(pay floor\).*changed since it was verified/is);
    };
    await db.minimumWageRule.update({ where: { id: copy.id }, data: { monthlyAmount: "60000" } });
    await stopped();
    await restore();
    await db.minimumWageStateAmount.create({ data: { ruleId: copy.id, state: "Lagos", monthlyAmount: "85000" } });
    await stopped();
    await restore();
    await db.minimumWageRule.update({ where: { id: copy.id }, data: { countedComponents: ["BASIC"] } });
    await stopped();
    await restore();
    expect((await gateVerdict(client.id)).mw!.verified).toBe(true);
  });

  it("the switch-off hint appears only when the minimum wage is the reason", async () => {
    const pension = await db.pensionRule.findFirstOrThrow({ where: { organizationId: client.id }, orderBy: { effectiveFrom: "desc" } });
    await db.pensionRule.update({ where: { id: pension.id }, data: { employerRate: Number(pension.employerRate) + 1 } });
    try {
      const err = await enforceVerifiedRules(ctx, d("2026-10-31"), "calculate").then(() => null, (e: Error) => e);
      expect(err?.message).toMatch(/Pension/);
      expect(err?.message).not.toMatch(/Minimum wage page/i);
    } finally {
      await db.pensionRule.update({ where: { id: pension.id }, data: { employerRate: pension.employerRate } });
    }
  });
});

// ───────────────────────────── Switching the requirement off is the only way it goes away ─────────────────────────────

describe("the two-person switch-off removes the requirement, and nothing else does", () => {
  let bureauId: string;
  let staff: Staff;
  let a: { id: string };
  let b: { id: string };
  let ctx: Ctx;
  let admin1: Ctx;
  let admin2: Ctx;

  beforeAll(async () => {
    ({ bureauId, staff } = await newBureau());
    await onboard(staff, "Earlier Ltd");
    await verifyBureauRules(staff, bureauId, "2026-10-31", { minimumWage: false });
    await enterFloor(staff); // entered, never put through the library
    a = await onboard(staff, "Alpha Ltd");
    b = await onboard(staff, "Beta Ltd");
    await setEngagement(a.id, "ACTIVE");
    await setEngagement(b.id, "ACTIVE");
    ctx = asClient(staff.founder, a.id, bureauId);
    admin1 = await person(a.id, "COMPANY_ADMIN", "admin1");
    admin2 = await person(a.id, "COMPANY_ADMIN", "admin2");
  }, 300_000);

  it("a named approver exists, and the unverified minimum wage still stops the payroll (no bypass)", async () => {
    const payroll = await person(a.id, "PAYROLL_ADMIN", "named");
    await grantMinimumWageApprover(ctx, { clientOrgId: a.id, userId: payroll.userId, reason: "A second approver for this company while one administrator is away.", endsOn: iso(addDays(new Date(), 30)) });
    await expect(enforceVerifiedRules(ctx, d("2026-10-31"), "calculate")).rejects.toThrow(/minimum wage \(pay floor\)/i);
    await expect(enforceVerifiedRules(ctx, d("2026-10-31"), "approve")).rejects.toThrow(/minimum wage \(pay floor\)/i);
  });

  it("switched off through the two-person flow: the requirement is not asked for, so the same company is not stopped", async () => {
    const req = await requestMinimumWageOff(admin1, WHY);
    await decideMinimumWageChange(admin2, req.id, "APPROVE", "Agreed: the adviser's written confirmation was seen.");
    const { v, mw } = await gateVerdict(a.id);
    expect(mw).toBeUndefined();
    expect(v.verdicts.map((x) => x.kind)).toEqual(["TAX", "PENSION", "EMPLOYER_COST"]);
    expect(v.unverified).toEqual([]);
    for (const step of STEPS) await expect(enforceVerifiedRules(ctx, d("2026-10-31"), step), step).resolves.toBeUndefined();
    expect((await minimumWageStatus(ctx)).applies).toBe(false);
  });

  it("another company of the same bureau is not affected by that switch-off", async () => {
    const { mw } = await gateVerdict(b.id);
    expect(mw).toMatchObject({ verified: false });
    await expect(enforceVerifiedRules(asClient(staff.founder, b.id, bureauId), d("2026-10-31"), "calculate")).rejects.toThrow(/minimum wage \(pay floor\)/i);
  });

  it("switched back on, the next step is stopped again (a run approved while it was off cannot be locked on an unverified floor)", async () => {
    await switchMinimumWageOn(admin1, "The adviser's confirmation was withdrawn, so the requirement applies again.");
    expect((await gateVerdict(a.id)).mw).toMatchObject({ verified: false });
    await expect(enforceVerifiedRules(ctx, d("2026-10-31"), "lock")).rejects.toThrow(/can't be locked.*minimum wage \(pay floor\)/is);
  });
});

// ───────────────────────────── Whose sign-off counts ─────────────────────────────

describe("one bureau's sign-off never verifies another bureau's client, even when the content is identical", () => {
  it("A's verified and published minimum wage does not make B's client verified", async () => {
    const A = await newBureau();
    const B = await newBureau();
    await onboard(A.staff, "A early");
    await verifyBureauRules(A.staff, A.bureauId, "2026-10-31", { minimumWage: false });
    const ruleA = await enterFloor(A.staff);
    await onboard(B.staff, "B early");
    await enterFloor(B.staff); // identical content, never put through B's library
    const clientB = await onboard(B.staff, "B client");
    await setEngagement(clientB.id, "ACTIVE");
    const rel = await proposeFloor(A.staff, ruleA.id);
    await signAs(A.staff.hr, rel.id);
    await signAs(A.staff.reviewer, rel.id);
    await publishRelease(A.staff.officer, rel.id);
    const copyB = await db.minimumWageRule.findFirstOrThrow({ where: { organizationId: clientB.id } });
    const masterA = await db.minimumWageRule.findFirstOrThrow({ where: { id: ruleA.id } });
    expect([copyB.monthlyAmount.toString(), copyB.effectiveFrom.toISOString()]).toEqual([masterA.monthlyAmount.toString(), masterA.effectiveFrom.toISOString()]);
    const { mw } = await gateVerdict(clientB.id);
    expect(mw).toMatchObject({ verified: false });
    expect(mw!.reason).toMatch(/never put through verification/i);
  }, 300_000);
});

describe("who is not gated is unchanged", () => {
  it("the bureau's own organization and an organization that is not a bureau client are not gated", async () => {
    const b = await newBureau();
    expect((await statutoryVerification(db, b.bureauId, d("2026-10-31"))).gated).toBe(false);
    const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
    expect(await statutoryVerification(db, dss.id, d("2026-09-30"))).toMatchObject({ gated: false, verdicts: [] });
  });
});

describe("the seeded demo client", () => {
  it("is a production client whose four required rules are verified, so the demo month is not stopped by the gate (the demo minimum wage is synthetic, signed by synthetic staff)", async () => {
    const acme = await db.organization.findUniqueOrThrow({ where: { code: "ACMEFAC" } });
    const v = await statutoryVerification(db, acme.id, d("2026-10-31"));
    expect(v.gated).toBe(true);
    expect(v.verdicts.map((x) => [x.kind, x.verified])).toEqual([["TAX", true], ["PENSION", true], ["EMPLOYER_COST", true], ["MINIMUM_WAGE", true]]);
    expect(v.unverified).toEqual([]);
    // the source says plainly that this is demo data and not a real verification
    const release = await db.ruleRelease.findFirstOrThrow({ where: { bureauOrganizationId: acme.bureauOrganizationId!, kind: "MINIMUM_WAGE" } });
    expect(release.source).toMatch(/demo data/i);
  });
});
