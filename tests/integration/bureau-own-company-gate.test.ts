/**
 * Rule 3 for the BUREAU'S OWN company (docs/plans/bureau-own-company-gate.md, #419; the founder answered "yes" to question 2 and "go" on 2026-12-19, taking the plan's recommended answers).
 * The bureau's own rule tables are the master set that HR and Finance sign in its Statutory Rule Library, and its own payroll reads those same rows. So when the bureau's own company has been
 * MARKED as a production company, payroll is stopped at calculate, supplementary, submit, approve and lock unless every required rule in force is exactly what HR and Finance signed, in the
 * bureau's own library. A bureau that is not marked is told, not stopped. Every case builds its own bureau (never the shared demo company).
 */
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { enableBureau, onboardClient } from "@/server/services/bureau";
import { minimumWageStatus } from "@/server/services/minimum-wage-status";
import { copyStatutoryRules } from "@/server/services/statutory";
import { enforceVerifiedRules, statutoryVerification, type VerificationStep } from "@/server/services/statutory-verification";
import { verifyBureauRules } from "../../prisma/demo-client";
import { isolatedOrg, uid } from "../helpers";

const ON = "2026-10-31";
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const STEPS: VerificationStep[] = ["calculate", "supplementary", "submit", "approve", "lock"];

async function person(orgId: string, role: Ctx["role"], label: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@bog.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}
type Staff = { founder: Ctx; officer: Ctx; reviewer: Ctx; hr: Ctx };

/** Put the bureau's own rules through its library (propose, HR sign, Finance sign, publish). Publishing needs at least one client to publish to, so a throwaway client is onboarded first (it plays no part in the checks on the bureau's own company). */
async function signLibrary(staff: Staff, bureauId: string): Promise<void> {
  await onboardClient(staff.founder, { name: `Own Gate Publish Target ${uid()}`, code: `PT${uid()}`, package: "PAYROLL_COMPLIANCE", startDate: "2026-10-01", termMonths: 12, perEmployeeRate: 2500, monthlyMinimum: 50000, onboardingFee: 0 } as never);
  await verifyBureauRules(staff, bureauId, ON);
}

/** A bureau whose own statutory tables are the demo company's, and whose rules have NOT been put through the library. */
async function newBureau(opts: { production: boolean }): Promise<{ bureauId: string; staff: Staff }> {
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
  if (opts.production) await db.organization.update({ where: { id: t.org.id }, data: { isProduction: true } });
  return { bureauId: t.org.id, staff };
}
const blocks = (orgId: string) => db.auditLog.findMany({ where: { organizationId: orgId, action: "PAYROLL_BLOCKED_UNVERIFIED_RULES" }, orderBy: { createdAt: "asc" } });

describe("a bureau's own company that is marked as a production company", () => {
  it("is stopped at every step while its rules were never put through its library, naming the rules, and each stop is audited", async () => {
    const { bureauId, staff } = await newBureau({ production: true });
    const v = await statutoryVerification(db, bureauId, d(ON));
    expect(v).toMatchObject({ gated: true, ownLibrary: true, bureauClient: false, noLibrary: false });
    expect(v.verdicts.map((x) => x.kind)).toEqual(["TAX", "PENSION", "EMPLOYER_COST", "MINIMUM_WAGE"]);
    expect(v.unverified.length).toBeGreaterThan(0);
    for (const step of STEPS) await expect(enforceVerifiedRules(staff.officer, d(ON), step)).rejects.toThrow(/statutory rule has not been verified/i);
    const log = await blocks(bureauId);
    expect(log).toHaveLength(STEPS.length);
    expect((log[0].newValue as { rules: { kind: string }[] }).rules.map((r) => r.kind)).toContain("TAX");
  });

  it("passes every step once all four rules are signed by HR and by Finance (neither the proposer) in its own library", async () => {
    const { bureauId, staff } = await newBureau({ production: true });
    await signLibrary(staff, bureauId);
    const v = await statutoryVerification(db, bureauId, d(ON));
    expect(v.gated).toBe(true);
    expect(v.unverified).toEqual([]);
    expect(v.verdicts.map((x) => [x.kind, x.verified])).toEqual([["TAX", true], ["PENSION", true], ["EMPLOYER_COST", true], ["MINIMUM_WAGE", true]]);
    for (const step of STEPS) await expect(enforceVerifiedRules(staff.officer, d(ON), step)).resolves.toBeUndefined();
    expect(await blocks(bureauId)).toHaveLength(0);
  });

  it("is stopped again when a rule is changed after it was signed (the same as a client)", async () => {
    const { bureauId, staff } = await newBureau({ production: true });
    await signLibrary(staff, bureauId);
    const rule = await db.pensionRule.findFirstOrThrow({ where: { organizationId: bureauId }, orderBy: { effectiveFrom: "desc" } });
    await db.pensionRule.update({ where: { id: rule.id }, data: { employerRate: Number(rule.employerRate) + 1 } });
    const v = await statutoryVerification(db, bureauId, d(ON));
    expect(v.unverified.map((x) => x.kind)).toEqual(["PENSION"]);
    expect(v.unverified[0].reason).toMatch(/changed since it was verified/i);
    await expect(enforceVerifiedRules(staff.officer, d(ON), "lock")).rejects.toThrow(/pension/i);
  });

  it("is not satisfied by another bureau's signatures, even for rules with identical content", async () => {
    const [a, b] = [await newBureau({ production: true }), await newBureau({ production: true })];
    await signLibrary(a.staff, a.bureauId);
    await expect(enforceVerifiedRules(a.staff.officer, d(ON), "approve")).resolves.toBeUndefined();
    await expect(enforceVerifiedRules(b.staff.officer, d(ON), "approve")).rejects.toThrow(/statutory rule has not been verified/i);
    expect(await blocks(a.bureauId)).toHaveLength(0);
  });

  it("gets the same verdicts as a client of that bureau for the same rules (one implementation)", async () => {
    const { bureauId, staff } = await newBureau({ production: true });
    const { client } = await onboardClient(staff.founder, { name: `Own Gate Client ${uid()}`, code: `OG${uid()}`, package: "PAYROLL_COMPLIANCE", startDate: "2026-10-01", termMonths: 12, perEmployeeRate: 2500, monthlyMinimum: 50000, onboardingFee: 0 } as never);
    await verifyBureauRules(staff, bureauId, ON);
    const own = await statutoryVerification(db, bureauId, d(ON));
    const theirs = await statutoryVerification(db, client.id, d(ON));
    const shape = (v: typeof own) => v.verdicts.map((x) => [x.kind, x.label, x.verified, x.signedBy.map((s) => s.slot).sort()]);
    expect(shape(own)).toEqual(shape(theirs));
  });
});

describe("everything else is as it was", () => {
  it("a bureau's own company that is NOT marked production is told which rule is unverified, but is not stopped", async () => {
    const { bureauId, staff } = await newBureau({ production: false });
    const v = await statutoryVerification(db, bureauId, d(ON));
    expect(v).toMatchObject({ gated: false, ownLibrary: true });
    expect(v.unverified.length).toBeGreaterThan(0);
    for (const step of STEPS) await expect(enforceVerifiedRules(staff.officer, d(ON), step)).resolves.toBeUndefined();
    expect(await blocks(bureauId)).toHaveLength(0);
  });

  it("a company with no bureau that is not a bureau is still judged by the closed door, and has no library of its own", async () => {
    const t = await isolatedOrg();
    await db.organization.update({ where: { id: t.org.id }, data: { isProduction: true } });
    expect(await statutoryVerification(db, t.org.id, d(ON))).toMatchObject({ noLibrary: true, ownLibrary: false, gated: true, bureauClient: false });
  });

  it("a client of a bureau is judged by its bureau's library as before (never as an own library)", async () => {
    const { staff } = await newBureau({ production: false });
    const { client } = await onboardClient(staff.founder, { name: `Own Gate Client ${uid()}`, code: `OG${uid()}`, package: "PAYROLL_COMPLIANCE", startDate: "2026-10-01", termMonths: 12, perEmployeeRate: 2500, monthlyMinimum: 50000, onboardingFee: 0 } as never);
    expect(await statutoryVerification(db, client.id, d(ON))).toMatchObject({ bureauClient: true, ownLibrary: false, noLibrary: false });
  });
});

describe("the company's Minimum wage page and the gate agree for a bureau's own company", () => {
  it("shows the verdict of the bureau's own library, equal to the gate's", async () => {
    const { bureauId, staff } = await newBureau({ production: true });
    const before = await minimumWageStatus(staff.founder, ON);
    expect(before.ownLibrary).toBe(true);
    // this bureau has entered no minimum wage rule yet, so the page has no rule to show (the same as for a client); the gate meanwhile lists the missing rule as unverified
    expect(before.current).toBeNull();
    expect(before.verdict).toBeNull();
    expect((await statutoryVerification(db, bureauId, d(ON))).unverified.map((v) => v.kind)).toContain("MINIMUM_WAGE");
    await signLibrary(staff, bureauId);
    const page = await minimumWageStatus(staff.founder, ON);
    const gate = (await statutoryVerification(db, bureauId, d(ON))).verdicts.find((v) => v.kind === "MINIMUM_WAGE");
    expect(page.verdict).toMatchObject({ kind: "MINIMUM_WAGE", verified: true });
    expect([page.verdict?.label, page.verdict?.verified, page.verdict?.signedBy.map((s) => s.slot).sort()]).toEqual([gate?.label, gate?.verified, gate?.signedBy.map((s) => s.slot).sort()]);
  });

  it("a company that is not a bureau and has no bureau shows no verdict and is not an own library", async () => {
    const t = await isolatedOrg();
    const s = await minimumWageStatus(t.ctx("PAYROLL_ADMIN"), ON);
    expect(s).toMatchObject({ ownLibrary: false, bureauClient: false, verdict: null });
  });
});
