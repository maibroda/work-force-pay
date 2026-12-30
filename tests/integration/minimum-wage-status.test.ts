import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import type { MinimumWageRuleInput } from "@/lib/minimum-wage";
import { describeMinimumWageRule } from "@/lib/minimum-wage-view";
import { enableBureau, onboardClient } from "@/server/services/bureau";
import { createMinimumWageRule, getRelease, proposeRelease, publishRelease, verifyRelease } from "@/server/services/rule-library";
import { minimumWageRuleToInput } from "@/server/services/minimum-wage-rules";
import { minimumWageStatus } from "@/server/services/minimum-wage-status";
import { isolatedOrg, uid } from "../helpers";

/**
 * Bulk onboarding 3b, slice 1b-D2 (docs/plans/minimum-wage-1b-d-screens.md): what the company's "Minimum wage" page reads (whether the requirement applies, the rule in force, whether it is verified, by whom
 * and when, the next version), and what the release page shows HR and Finance before they sign. Nothing here changes whether a payroll may run (slice 1b-C). All figures are invented, except the founder's
 * provisional 70,000 a month from 19 July 2024.
 */
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const NOTE = "Checked the amount and date against the adviser's note";

async function person(orgId: string, role: Ctx["role"], label: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@minwage.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}
const rule = (over: Partial<MinimumWageRuleInput> = {}): MinimumWageRuleInput => ({
  version: "2024.1",
  effectiveFrom: "2024-07-19",
  jurisdiction: "Federal Republic of Nigeria",
  monthlyAmount: "70000",
  stateAmounts: [{ state: "Lagos", monthlyAmount: "85000" }],
  countedComponents: ["BASIC", "HOUSING"],
  componentsConfirmed: true,
  categories: [],
  exemptionsNote: "Apprentices are exempt.",
  ...over,
});

/** A bureau with its three older rules, the people who enter and sign, and two clients. */
async function world() {
  const t = await isolatedOrg();
  const founder = await person(t.org.id, "COMPANY_ADMIN", "founder");
  const officer = await person(t.org.id, "PAYROLL_ADMIN", "officer");
  const hr = await person(t.org.id, "HR_ADMIN", "hr");
  const finance = await person(t.org.id, "FINANCE", "finance");
  await enableBureau(founder);
  await db.taxRule.create({
    data: {
      organizationId: t.org.id, code: "NG-PAYE", name: "PAYE", version: "2026.1", effectiveFrom: d("2026-01-01"),
      bands: { create: [{ sortOrder: 1, lowerBound: 0, upperBound: 800000, rate: 0 }, { sortOrder: 2, lowerBound: 800000, upperBound: null, rate: 15 }] },
      reliefs: { create: [{ code: "PENSION", name: "Pension", type: "EMPLOYEE_PENSION" }] },
      exemptions: { create: [{ code: "MIN", description: "Minimum wage", annualGrossCeiling: 840000 }] },
    },
  });
  await db.pensionRule.create({ data: { organizationId: t.org.id, version: "v1", employeeRate: 8, employerRate: 10, pensionableCodes: ["BASIC"], effectiveFrom: d("2020-01-01") } });
  await db.payrollRule.create({ data: { organizationId: t.org.id, version: "v1", effectiveFrom: d("2020-01-01") } });
  await db.employerCostRule.create({ data: { organizationId: t.org.id, version: "v1", effectiveFrom: d("2020-01-01") } });
  const onboard = (name: string) => onboardClient(founder, { name, code: `W${uid()}`, package: "ENTERPRISE", startDate: "2026-11-01", termMonths: 12 } as never).then((r) => r.client);
  const a = await onboard("Client A");
  const b = await onboard("Client B");
  /** What a company's own user sees: a person of that company with the given role. */
  const inCompany = (orgId: string, role: Ctx["role"], label = "viewer") => person(orgId, role, label);
  return { t, founder, officer, hr, finance, a, b, inCompany };
}
type World = Awaited<ReturnType<typeof world>>;

/** Enter, propose, sign by HR and Finance, and publish a version to every client. */
async function release(w: World, over: Partial<MinimumWageRuleInput> = {}) {
  const r = await createMinimumWageRule(w.officer, rule(over));
  const rel = await proposeRelease(w.officer, { kind: "MINIMUM_WAGE", ruleId: r.id, summary: "National minimum wage", jurisdiction: "Test jurisdiction", category: "All employees", source: "Minimum wage act circular, to be confirmed with the adviser" } as never);
  await verifyRelease(w.hr, rel.id, NOTE);
  await verifyRelease(w.finance, rel.id, "Agrees with the circular the adviser quoted");
  await publishRelease(w.officer, rel.id);
  return { rule: r, rel };
}
const ON = "2026-12-14";

describe("the company's Minimum wage page: what it reads", () => {
  it("a company that holds no rule yet says so, with the requirement ON and nothing to verify", async () => {
    const w = await world();
    const s = await minimumWageStatus(await w.inCompany(w.a.id, "PAYROLL_ADMIN"), ON);
    expect(s).toMatchObject({ applies: true, bureauClient: true, current: null, next: null, verdict: null });
  });

  it("a published, signed rule shows as verified, with the rule's figures, who signed and when", async () => {
    const w = await world();
    await release(w);
    const s = await minimumWageStatus(await w.inCompany(w.a.id, "PAYROLL_ADMIN"), ON);
    expect(s.current).toMatchObject({ version: "2024.1", effectiveFrom: "2024-07-19", effectiveTo: null });
    expect(s.verdict?.verified).toBe(true);
    expect(s.verdict?.signedBy.map((x) => x.slot).sort()).toEqual(["FINANCE", "HR"]);
    expect(s.verdict?.signedBy.find((x) => x.slot === "HR")?.name).toBe(w.hr.name);
    expect(s.verdict?.signedBy.find((x) => x.slot === "FINANCE")?.name).toBe(w.finance.name);
    expect(s.verdict?.signedBy.every((x) => x.at instanceof Date)).toBe(true);
    const text = JSON.stringify(s.current?.description);
    expect(text).toMatch(/70,000\.00/);
    expect(text).toMatch(/85,000\.00/);
  });

  it("a company copy that no longer matches what was signed is NOT verified, and the page says why", async () => {
    const w = await world();
    await release(w);
    await db.minimumWageRule.updateMany({ where: { organizationId: w.a.id }, data: { monthlyAmount: 60000 } });
    const s = await minimumWageStatus(await w.inCompany(w.a.id, "PAYROLL_ADMIN"), ON);
    expect(s.verdict?.verified).toBe(false);
    expect(s.verdict?.reason).toMatch(/differ|not match|changed|signed/i);
    // the other client still holds exactly what was signed
    expect((await minimumWageStatus(await w.inCompany(w.b.id, "PAYROLL_ADMIN"), ON)).verdict?.verified).toBe(true);
  });

  it("shows a version dated ahead as the next one, and the version in force until then", async () => {
    const w = await world();
    await release(w);
    await release(w, { version: "2027.1", effectiveFrom: "2027-03-01", monthlyAmount: "90000", stateAmounts: [] });
    const s = await minimumWageStatus(await w.inCompany(w.a.id, "PAYROLL_ADMIN"), ON);
    expect(s.current).toMatchObject({ version: "2024.1", effectiveTo: "2027-02-28" });
    expect(s.next).toMatchObject({ version: "2027.1", effectiveFrom: "2027-03-01" });
    const later = await minimumWageStatus(await w.inCompany(w.a.id, "PAYROLL_ADMIN"), "2027-03-02");
    expect(later.current?.version).toBe("2027.1");
    expect(later.next).toBeNull();
  });

  it("shows the requirement as OFF when the company has switched it off (the rule is still shown)", async () => {
    const w = await world();
    await release(w);
    await db.organization.update({ where: { id: w.a.id }, data: { minimumWageApplies: false } });
    const s = await minimumWageStatus(await w.inCompany(w.a.id, "PAYROLL_ADMIN"), ON);
    expect(s.applies).toBe(false);
    expect(s.current?.version).toBe("2024.1");
  });

  it("a company that is not a bureau client has no library to verify against: no verdict, and it says so", async () => {
    const t = await isolatedOrg();
    const s = await minimumWageStatus(t.ctx("PAYROLL_ADMIN", null, 1), ON);
    expect(s).toMatchObject({ bureauClient: false, verdict: null, current: null });
  });

  it("tenant isolation: each company reads only its own copy, never the other client's or the bureau's", async () => {
    const w = await world();
    await release(w);
    // client B is given a different figure of its own (a different copy), A keeps what was published
    await db.minimumWageRule.updateMany({ where: { organizationId: w.b.id }, data: { monthlyAmount: 71000 } });
    const sa = await minimumWageStatus(await w.inCompany(w.a.id, "PAYROLL_ADMIN"), ON);
    const sb = await minimumWageStatus(await w.inCompany(w.b.id, "PAYROLL_ADMIN"), ON);
    expect(JSON.stringify(sa.current?.description)).toMatch(/70,000\.00/);
    expect(JSON.stringify(sa.current?.description)).not.toMatch(/71,000\.00/);
    expect(JSON.stringify(sb.current?.description)).toMatch(/71,000\.00/);
    expect(JSON.stringify(sb.current?.description)).not.toMatch(/70,000\.00/);
    expect(sa.current?.id).not.toBe(sb.current?.id);
  });

  it("tenant isolation: another client's future-dated rule is never shown as this company's next version", async () => {
    const w = await world();
    await release(w);
    await db.minimumWageRule.create({ data: { organizationId: w.b.id, version: "B-ONLY", jurisdiction: "Federal Republic of Nigeria", monthlyAmount: 99000, effectiveFrom: d("2027-06-01"), componentsConfirmed: true, createdBy: "test" } });
    expect((await minimumWageStatus(await w.inCompany(w.a.id, "PAYROLL_ADMIN"), ON)).next).toBeNull();
    expect((await minimumWageStatus(await w.inCompany(w.b.id, "PAYROLL_ADMIN"), ON)).next).toMatchObject({ version: "B-ONLY" });
  });

  it("needs the right to see payroll: payroll, finance, HR and auditor roles may read it; supervisors, employees and sales roles may not", async () => {
    const w = await world();
    for (const role of ["PAYROLL_ADMIN", "FINANCE", "AUDITOR", "COMPANY_ADMIN"] as const) {
      expect(can(role, "payroll.view"), role).toBe(true);
      await expect(minimumWageStatus(await w.inCompany(w.a.id, role), ON), role).resolves.toBeTruthy();
    }
    for (const role of ["SUPERVISOR", "EMPLOYEE", "SALES_REP"] as const) {
      expect(can(role, "payroll.view"), role).toBe(false);
      await expect(minimumWageStatus(await w.inCompany(w.a.id, role), ON), role).rejects.toThrow(/permission/);
    }
  });
});

describe("the release page: what HR and Finance are shown before they sign", () => {
  it("the release carries the whole rule, and the display built from it shows every figure being signed", async () => {
    const w = await world();
    const r = await createMinimumWageRule(w.officer, rule({ version: "2024.9", monthlyAmount: "70000.50", stateAmounts: [{ state: "Rivers", monthlyAmount: "80250.25" }], categories: ["SECURITY"] }));
    const rel = await proposeRelease(w.officer, { kind: "MINIMUM_WAGE", ruleId: r.id, summary: "National minimum wage", jurisdiction: "Test jurisdiction", category: "All employees", source: "Minimum wage act circular, to be confirmed with the adviser" } as never);
    const got = await getRelease(w.hr, rel.id);
    expect(got?.master?.kind).toBe("MINIMUM_WAGE");
    if (got?.master?.kind !== "MINIMUM_WAGE") throw new Error("expected a minimum wage master");
    const shown = describeMinimumWageRule(minimumWageRuleToInput(got.master.row));
    const text = JSON.stringify(shown);
    for (const needle of ["2024.9", "70,000.50", "Rivers", "80,250.25", "BASIC", "HOUSING", "SECURITY", "Apprentices are exempt.", got.rel.checksum.slice(0, 16)]) expect(text, needle).toContain(needle);
    expect(shown.signable).toBe(true);
  });

  it("a release whose components were never confirmed shows 'cannot be signed yet', and HR cannot sign it", async () => {
    const w = await world();
    const r = await createMinimumWageRule(w.officer, rule({ componentsConfirmed: false }));
    const rel = await proposeRelease(w.officer, { kind: "MINIMUM_WAGE", ruleId: r.id, summary: "National minimum wage", jurisdiction: "Test jurisdiction", category: "All employees", source: "Minimum wage act circular, to be confirmed with the adviser" } as never);
    const got = await getRelease(w.hr, rel.id);
    if (got?.master?.kind !== "MINIMUM_WAGE") throw new Error("expected a minimum wage master");
    const shown = describeMinimumWageRule(minimumWageRuleToInput(got.master.row));
    expect(shown.signable).toBe(false);
    expect(shown.notices.join(" ")).toMatch(/cannot be signed yet/i);
    await expect(verifyRelease(w.hr, rel.id, NOTE)).rejects.toThrow(/not been confirmed/i);
  });
});
