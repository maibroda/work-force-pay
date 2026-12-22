/**
 * The two minimum wage WARNINGS must agree with the gate for a bureau's own company (follow-up to #423, docs/plans/bureau-own-company-gate.md; the founder said "Build it" on 2026-12-22).
 * The pay-run warning (minimum-wage-pay-check.ts) and the onboarding wage-floor check (onboarding-wage-floor.ts) say "This figure has not been verified." when the rule in force is not exactly what
 * HR and Finance signed. They used to look only for the company's BUREAU, so a bureau's own company always read as unverified even when its own library had signed the rule, while the gate and the
 * Minimum wage page said verified. Both now look in the same library the gate uses (the bureau, or the company's own when it is the bureau). They only warn: nothing here stops or changes any pay.
 * Every case builds its own companies (never the shared demo company).
 */
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { enableBureau, onboardClient } from "@/server/services/bureau";
import { minimumWagePayCheckFor } from "@/server/services/minimum-wage-pay-check";
import { loadWageFloorReference } from "@/server/services/onboarding-wage-floor";
import { copyStatutoryRules } from "@/server/services/statutory";
import { verifyBureauRules } from "../../prisma/demo-client";
import { isolatedOrg, uid } from "../helpers";

const ON = "2026-10-31";
const d = (s: string) => new Date(`${s}T00:00:00Z`);
type Staff = { founder: Ctx; officer: Ctx; reviewer: Ctx; hr: Ctx };

async function person(orgId: string, role: Ctx["role"], label: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@bog.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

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
  return { bureauId: t.org.id, staff };
}

/** Onboard a client of the bureau (also the client a release needs to be published to). */
const client = (staff: Staff) => onboardClient(staff.founder, { name: `Warn Client ${uid()}`, code: `WC${uid()}`, package: "PAYROLL_COMPLIANCE", startDate: "2026-10-01", termMonths: 12, perEmployeeRate: 2500, monthlyMinimum: 50000, onboardingFee: 0 } as never);

/** A minimum wage rule entered in the company's own tables and NOT signed by anyone (national figure 70,000.00, an invented test figure). */
const enterRule = (orgId: string) =>
  db.minimumWageRule.create({ data: { organizationId: orgId, version: "OLW-1", monthlyAmount: "70000", effectiveFrom: d("2024-07-19"), countedComponents: [], componentsConfirmed: true, categories: [], exemptionsNote: "", createdBy: "Test setup" } as never });

/** What the pay-run warning says about a person paid 60,000.00 a month (below 70,000.00). */
async function payWarning(orgId: string): Promise<string> {
  const check = await minimumWagePayCheckFor(orgId, d(ON));
  expect(check).not.toBeNull();
  const f = check!(
    { employeeId: "e-1", label: "EMP-000001 Test Person", categoryCode: null, overrides: [] },
    { segments: [{ hourly: false, paidDays: 30, rate: { monthlyGross: 60000, structure: [] }, beatId: null, beatName: "" }] } as never,
  );
  expect(f).not.toBeNull();
  return f!.message;
}
const floorVerified = async (orgId: string) => (await loadWageFloorReference(orgId)).rules.map((r) => r.verified);
const UNVERIFIED = /This figure has not been verified\./;

describe("the minimum wage warnings for a bureau's own company", () => {
  it("do not call the figure unverified once HR and Finance have signed it in the bureau's own library", async () => {
    const { bureauId, staff } = await newBureau();
    await client(staff);
    await verifyBureauRules(staff, bureauId, ON);
    expect(await payWarning(bureauId)).not.toMatch(UNVERIFIED);
    expect(await floorVerified(bureauId)).toEqual([true]);
  });

  it("still say the figure is unverified when it is entered but not signed", async () => {
    const { bureauId } = await newBureau();
    await enterRule(bureauId);
    expect(await payWarning(bureauId)).toMatch(UNVERIFIED);
    expect(await floorVerified(bureauId)).toEqual([false]);
  });

  it("say unverified again when the rule is changed after it was signed", async () => {
    const { bureauId, staff } = await newBureau();
    await client(staff);
    await verifyBureauRules(staff, bureauId, ON);
    await db.minimumWageRule.updateMany({ where: { organizationId: bureauId }, data: { monthlyAmount: "71000" } });
    expect(await payWarning(bureauId)).toMatch(UNVERIFIED);
    expect(await floorVerified(bureauId)).toEqual([false]);
  });

  it("are not satisfied by another bureau's signatures", async () => {
    const a = await newBureau();
    await client(a.staff);
    await verifyBureauRules(a.staff, a.bureauId, ON);
    const b = await newBureau();
    await enterRule(b.bureauId);
    expect(await payWarning(b.bureauId)).toMatch(UNVERIFIED);
    expect(await floorVerified(b.bureauId)).toEqual([false]);
  });
});

describe("the minimum wage warnings are unchanged for the other companies", () => {
  it("a client of a bureau is judged by its bureau's library, as before", async () => {
    const { bureauId, staff } = await newBureau();
    const { client: c } = await client(staff);
    await verifyBureauRules(staff, bureauId, ON);
    expect(await payWarning(c.id)).not.toMatch(UNVERIFIED);
    expect(await floorVerified(c.id)).toEqual([true]);
  });

  it("a company with no bureau that is not a bureau always reads as unverified (no library to verify against)", async () => {
    const t = await isolatedOrg();
    await enterRule(t.org.id);
    expect(await payWarning(t.org.id)).toMatch(UNVERIFIED);
    expect(await floorVerified(t.org.id)).toEqual([false]);
  });
});
