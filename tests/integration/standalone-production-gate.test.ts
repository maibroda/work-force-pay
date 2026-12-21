/**
 * Rule 3 for a company that has NO bureau (docs/plans/minimum-wage-standalone-gaps.md, gap 1, option A, chosen by the founder on 2026-12-19).
 * The rules are verified in a bureau's Statutory Rule Library, so a company with no bureau has nothing to check against. If such a company has been marked as a production
 * company, payroll is STOPPED (closed door) at calculate, supplementary, submit, approve and lock, with the usual audit entry and no override. A company that is not marked
 * production, a demo company that is not marked, and every bureau client are exactly as before. Every case runs in its own company, never the shared demo company.
 */
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { NO_BUREAU_LIBRARY_MESSAGE } from "@/lib/rule-verification";
import { createPeriod, runPayroll } from "@/server/services/payroll";
import { setProductionFlag } from "@/server/services/policy-activation";
import { enforceVerifiedRules, statutoryStatus, statutoryVerification, type VerificationStep } from "@/server/services/statutory-verification";
import { isolatedOrg } from "../helpers";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const STEPS: VerificationStep[] = ["calculate", "supplementary", "submit", "approve", "lock"];
const markProduction = (orgId: string, on = true) => db.organization.update({ where: { id: orgId }, data: { isProduction: on } });
const blocks = (orgId: string) => db.auditLog.findMany({ where: { organizationId: orgId, action: "PAYROLL_BLOCKED_UNVERIFIED_RULES" }, orderBy: { createdAt: "asc" } });

describe("a company with no bureau that is marked as a production company", () => {
  it("is stopped at every step, with the plain message, and each stop is written to the audit log with no rule list", async () => {
    const t = await isolatedOrg();
    await markProduction(t.org.id);
    const ctx = t.ctx("PAYROLL_ADMIN");
    for (const step of STEPS) await expect(enforceVerifiedRules(ctx, d("2100-03-31"), step)).rejects.toThrow(/has no bureau/i);
    await expect(enforceVerifiedRules(ctx, d("2100-03-31"), "calculate")).rejects.toThrow(NO_BUREAU_LIBRARY_MESSAGE);
    const log = await blocks(t.org.id);
    expect(log).toHaveLength(STEPS.length + 1);
    expect(log.slice(0, STEPS.length).map((l) => (l.newValue as { step: string }).step)).toEqual(STEPS);
    expect(log[0].newValue).toMatchObject({ step: "calculate", onDate: "2100-03-31", reason: "NO_BUREAU_LIBRARY", rules: [] });
  });

  it("is stopped by the real payroll calculation too, before anything is saved", async () => {
    const t = await isolatedOrg();
    await markProduction(t.org.id);
    const ctx = t.ctx("PAYROLL_ADMIN");
    const period = await createPeriod(ctx, 2100, 3);
    await expect(runPayroll(ctx, period.id)).rejects.toThrow(/has no bureau/i);
    expect(await db.payrollRun.count({ where: { periodId: period.id } })).toBe(0);
  });

  it("is reported by the status as gated with no library, never as a bureau client", async () => {
    const t = await isolatedOrg();
    await markProduction(t.org.id);
    const ctx = t.ctx("PAYROLL_ADMIN");
    const period = await createPeriod(ctx, 2100, 4);
    const s = await statutoryStatus(ctx, period.id);
    expect(s).toMatchObject({ bureauClient: false, noLibrary: true, gated: true, verdicts: [], unverified: [] });
    expect(await statutoryVerification(db, t.org.id, d("2100-04-30"))).toMatchObject({ bureauClient: false, noLibrary: true, gated: true });
  });

  it("is stopped because of the production mark, not the demo flag: a demo company that is marked is stopped like any other", async () => {
    const t = await isolatedOrg();
    await db.organization.update({ where: { id: t.org.id }, data: { isDemo: true, isProduction: true } });
    await expect(enforceVerifiedRules(t.ctx("PAYROLL_ADMIN"), d("2100-03-31"), "approve")).rejects.toThrow(/has no bureau/i);
  });

  it("is let through again, on the next step, when the production mark is taken off", async () => {
    const t = await isolatedOrg();
    const admin = t.ctx("SUPER_ADMIN");
    await setProductionFlag(admin, true, "Test: marking this company as production for the gate check.");
    await expect(enforceVerifiedRules(admin, d("2100-03-31"), "lock")).rejects.toThrow(/has no bureau/i);
    await setProductionFlag(admin, false, "Test: taking the production mark off again for the gate check.");
    await expect(enforceVerifiedRules(admin, d("2100-03-31"), "lock")).resolves.toBeUndefined();
  });

  it("does not affect another company: only the marked company is stopped", async () => {
    const [a, b] = [await isolatedOrg(), await isolatedOrg()];
    await markProduction(a.org.id);
    await expect(enforceVerifiedRules(a.ctx("PAYROLL_ADMIN"), d("2100-03-31"), "calculate")).rejects.toThrow(/has no bureau/i);
    await expect(enforceVerifiedRules(b.ctx("PAYROLL_ADMIN"), d("2100-03-31"), "calculate")).resolves.toBeUndefined();
    expect(await blocks(b.org.id)).toHaveLength(0);
  });
});

describe("everything else is as it was", () => {
  it("a company with no bureau that is NOT marked production is not gated and not stopped", async () => {
    const t = await isolatedOrg();
    expect(await statutoryVerification(db, t.org.id, d("2100-03-31"))).toMatchObject({ bureauClient: false, noLibrary: false, gated: false, verdicts: [], unverified: [] });
    for (const step of STEPS) await expect(enforceVerifiedRules(t.ctx("PAYROLL_ADMIN"), d("2100-03-31"), step)).resolves.toBeUndefined();
    expect(await blocks(t.org.id)).toHaveLength(0);
  });

  it("a client of a bureau that is also marked production is judged by the bureau's library, never by 'no bureau'", async () => {
    const [bureau, client] = [await isolatedOrg(), await isolatedOrg()];
    await db.organization.update({ where: { id: bureau.org.id }, data: { isBureau: true } });
    await db.organization.update({ where: { id: client.org.id }, data: { bureauOrganizationId: bureau.org.id, isProduction: true } });
    const v = await statutoryVerification(db, client.org.id, d("2100-03-31"));
    expect(v.bureauClient).toBe(true);
    expect(v.noLibrary).toBe(false);
  });

  // CHANGED 2026-12-19 on purpose, on the founder's decision (plan docs/plans/bureau-own-company-gate.md, #419: question 2 answered yes, then "go"): this test used to pin that the bureau's own
  // company, marked production, was not caught at all (a separate finding). It is now judged against its OWN library, so it is gated, and it is never "no library". The new rule is tested in
  // tests/integration/bureau-own-company-gate.test.ts.
  it("the bureau's own company, marked production, is never the closed door: it is judged against its own library", async () => {
    const t = await isolatedOrg();
    await db.organization.update({ where: { id: t.org.id }, data: { isBureau: true, isProduction: true } });
    expect(await statutoryVerification(db, t.org.id, d("2100-03-31"))).toMatchObject({ noLibrary: false, ownLibrary: true, gated: true });
  });
});
