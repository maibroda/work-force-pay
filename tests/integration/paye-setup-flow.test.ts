import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { d } from "@/lib/dates";
import { enableBureau, onboardClient } from "@/server/services/bureau";
import { proposeRelease, publishRelease, verifyRelease } from "@/server/services/rule-library";
import { checkPayeSetup, payeSetupState, previewPayeSetup, saveDraftPaye } from "@/server/services/paye-setup";
import { createTaxRuleVersion, taxRuleFor } from "@/server/services/statutory";
import { payrollSetupStatus } from "@/server/services/payroll-setup";
import { isolatedOrg, uid } from "../helpers";

/**
 * THE GUIDED FIRST PAYE SETUP, END TO END (docs/plans/first-paye-setup.md, slices 2 and 3). A bureau with no PAYE rule saves one as a draft; it is switched on only when it is published after
 * HR and Finance have both signed it. Every figure is invented. Each test builds its own bureau.
 */
async function person(orgId: string, role: Ctx["role"], label: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@payesetup.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}
async function world() {
  const t = await isolatedOrg();
  const founder = await person(t.org.id, "COMPANY_ADMIN", "founder");
  const officer = await person(t.org.id, "PAYROLL_ADMIN", "officer");
  const hr = await person(t.org.id, "HR_ADMIN", "hr");
  const finance = await person(t.org.id, "FINANCE", "finance");
  await enableBureau(founder);
  await db.pensionRule.create({ data: { organizationId: t.org.id, version: "v1", employeeRate: 8, employerRate: 10, pensionableCodes: ["BASIC"], effectiveFrom: d("2020-01-01") } });
  await db.payrollRule.create({ data: { organizationId: t.org.id, version: "v1", effectiveFrom: d("2020-01-01") } });
  await db.employerCostRule.create({ data: { organizationId: t.org.id, version: "v1", effectiveFrom: d("2020-01-01") } });
  const onboard = (name: string) => onboardClient(founder, { name, code: `P${uid()}`, package: "ENTERPRISE", startDate: "2026-11-01", termMonths: 12 } as never).then((r) => r.client);
  return { t, orgId: t.org.id, founder, officer, hr, finance, onboard };
}
type World = Awaited<ReturnType<typeof world>>;
const schedule = (over: Record<string, unknown> = {}) => ({
  code: "SETUP-PAYE", name: "Invented schedule", version: "S1", legalBasis: "Invented source, section 1", effectiveFrom: "2087-01-01",
  bands: [{ lowerBound: 0, upperBound: 100_000, rate: 5 }, { lowerBound: 100_000, upperBound: null, rate: 10 }],
  reliefs: [{ code: "FIX", name: "Invented fixed", type: "FIXED_ANNUAL" as const, amount: 1000 }], exemptions: [],
  payeDueDay: 10, annualReturnMonth: 3, annualReturnDay: 31, latePenaltyPct: 10, ...over,
});
const ruleCount = (orgId: string) => db.taxRule.count({ where: { organizationId: orgId } });
const propose = (w: World, ruleId: string) => proposeRelease(w.officer, { kind: "TAX", ruleId, summary: "First PAYE rule, invented", jurisdiction: "Test jurisdiction", category: "All employees", source: "Invented source, section 1" } as never);
const sign = async (w: World, id: string) => { await verifyRelease(w.hr, id, "Checked against the adviser's invented note"); await verifyRelease(w.finance, id, "Agrees with the same invented note"); };

describe("who the guided setup is for", () => {
  it("a bureau with no active PAYE rule is ready; its client is told the bureau publishes it; a standalone company is told it cannot; a company with a rule is told it has one", async () => {
    const w = await world();
    const client = await w.onboard("Client A");
    expect((await payeSetupState(w.founder)).kind).toBe("READY");
    const c = await payeSetupState({ ...w.founder, orgId: client.id });
    expect(c).toMatchObject({ kind: "CLIENT" });
    const alone = await isolatedOrg();
    expect((await payeSetupState(alone.ctx("COMPANY_ADMIN"))).kind).toBe("UNSUPPORTED");
    await createTaxRuleVersion(w.founder, schedule({ version: "LIVE", effectiveFrom: "2020-01-01" }));
    expect((await payeSetupState(w.founder)).kind).toBe("ACTIVE_EXISTS");
  });

  it("the server refuses a draft for a bureau's client, a standalone company, and a company that already has a rule, in words", async () => {
    const w = await world();
    const client = await w.onboard("Client A");
    await expect(saveDraftPaye({ ...w.founder, orgId: client.id }, schedule())).rejects.toThrow(/published by .* from its rule library, so they cannot be set up here/);
    const alone = await isolatedOrg();
    await expect(saveDraftPaye(alone.ctx("COMPANY_ADMIN"), schedule())).rejects.toThrow(/neither a bureau nor a bureau's client/);
    expect(await ruleCount(client.id)).toBe(0);
    expect(await ruleCount(alone.org.id)).toBe(0);
    await createTaxRuleVersion(w.founder, schedule({ version: "LIVE", effectiveFrom: "2020-01-01" }));
    await expect(saveDraftPaye(w.founder, schedule({ version: "S2" }))).rejects.toThrow(/already has an active PAYE rule/);
  });
});

describe("checking and previewing write nothing", () => {
  it("returns the problems in words, saves nothing, and only for someone with the settings permission", async () => {
    const w = await world();
    const bad = schedule({ bands: [{ lowerBound: 0, upperBound: 100_000, rate: 5 }, { lowerBound: 120_000, upperBound: null, rate: 10 }] });
    const before = [await ruleCount(w.orgId), await db.auditLog.count({ where: { organizationId: w.orgId } })];
    const r = await checkPayeSetup(w.founder, bad);
    expect(r.errors.some((e) => /gap/i.test(e.message))).toBe(true);
    await expect(checkPayeSetup(w.officer, schedule())).rejects.toThrow();
    await expect(previewPayeSetup(w.founder, bad, { regularTaxable: 50_000, irregularTaxable: 0, employeePension: 0, basic: 30_000 })).rejects.toThrow(/before previewing/);
    const p = await previewPayeSetup(w.founder, schedule(), { regularTaxable: 50_000, irregularTaxable: 0, employeePension: 0, basic: 30_000 });
    // 600,000 a year, relief 1,000, chargeable 599,000: 100,000 x 5% + 499,000 x 10% = 5,000 + 49,900 = 54,900 a year = 4,575.00 a month
    expect(p.annualChargeable).toBe(599_000);
    expect(p.annualTax).toBe(54_900);
    expect(p.monthlyPaye).toBe(4_575);
    expect([await ruleCount(w.orgId), await db.auditLog.count({ where: { organizationId: w.orgId } })]).toEqual(before);
  });
});

describe("saving, verifying and publishing", () => {
  it("a saved schedule is a switched-off draft: the payroll cannot use it, and a client onboarded after it has no PAYE rule", async () => {
    const w = await world();
    const rule = await saveDraftPaye(w.founder, schedule());
    expect(rule.active).toBe(false);
    await expect(taxRuleFor(db, w.orgId, d("2087-07-31"))).rejects.toThrow();
    const late = await w.onboard("Client late");
    expect(await ruleCount(late.id)).toBe(0);
    const state = await payeSetupState(w.founder);
    expect(state).toMatchObject({ kind: "READY", draft: { ruleId: rule.id, release: null } });
    const tax = (await payrollSetupStatus(w.founder, d("2087-07-31"))).items.find((i) => i.kind === "TAX")!;
    expect(tax.state).toBe("INACTIVE");
    expect(tax.fixHref).toBe("/settings/statutory/setup-paye");
  });

  it("a schedule with problems cannot be saved, and the server says what they are", async () => {
    const w = await world();
    await expect(saveDraftPaye(w.founder, schedule({ legalBasis: "" }))).rejects.toThrow(/law, section, gazette or circular/);
    expect(await ruleCount(w.orgId)).toBe(0);
  });

  it("is never switched on before both signatures: publishing a proposed or half-signed release is refused and the rule stays off", async () => {
    const w = await world();
    const rule = await saveDraftPaye(w.founder, schedule());
    const rel = await propose(w, rule.id);
    await expect(publishRelease(w.officer, rel.id)).rejects.toThrow(/verified by both HR and Finance/);
    await verifyRelease(w.hr, rel.id, "Checked against the adviser's invented note");
    await expect(publishRelease(w.officer, rel.id)).rejects.toThrow(/verified by both HR and Finance/);
    expect((await db.taxRule.findUniqueOrThrow({ where: { id: rule.id } })).active).toBe(false);
    expect((await payeSetupState(w.founder)) as { draft: { release: { signed: unknown[] } } }).toMatchObject({ draft: { release: { signed: [{ slot: "HR" }] } } });
    await expect(saveDraftPaye(w.founder, schedule({ version: "S2" }))).rejects.toThrow(/already with HR and Finance/);
  });

  it("publishing a fully signed draft switches it on, gives it to every client, and the signatures stay valid", async () => {
    const w = await world();
    const a = await w.onboard("Client A");
    const rule = await saveDraftPaye(w.founder, schedule());
    const b = await w.onboard("Client B");
    const rel = await propose(w, rule.id);
    await sign(w, rel.id);
    const results = await publishRelease(w.officer, rel.id);
    expect(results.map((r) => r.outcome).sort()).toEqual(["PUBLISHED", "PUBLISHED"]);
    expect((await db.taxRule.findUniqueOrThrow({ where: { id: rule.id } })).active).toBe(true);
    await expect(taxRuleFor(db, w.orgId, d("2087-07-31"))).resolves.toBeTruthy();
    for (const c of [a, b]) {
      const copy = await db.taxRule.findMany({ where: { organizationId: c.id }, include: { bands: true } });
      expect(copy).toHaveLength(1);
      expect(copy[0].active).toBe(true);
      expect(copy[0].bands.map((x) => Number(x.rate)).sort((x, y) => x - y)).toEqual([5, 10]);
    }
    const act = await db.auditLog.findMany({ where: { organizationId: w.orgId, action: "TAX_RULE_ACTIVATED", entityId: rule.id } });
    expect(act).toHaveLength(1);
    expect(JSON.stringify(act[0].newValue)).toMatch(/HR/);
    // the signatures still match the rule that is now switched on: a second publish gets as far as "every client already has it"
    await expect(publishRelease(w.officer, rel.id)).rejects.toThrow(/Every client already has this release/);
    expect((await payrollSetupStatus(w.founder, d("2087-07-31"))).items.find((i) => i.kind === "TAX")!.state).toBe("OK");
  });

  it("is refused, and the draft stays off, if another active PAYE rule has since been added on the same days", async () => {
    const w = await world();
    const a = await w.onboard("Client A");
    const rule = await saveDraftPaye(w.founder, schedule());
    const rel = await propose(w, rule.id);
    await sign(w, rel.id);
    await createTaxRuleVersion(w.founder, schedule({ code: "OTHER-PAYE", version: "O1" }));
    await expect(publishRelease(w.officer, rel.id)).rejects.toThrow(/another active PAYE rule/);
    expect((await db.taxRule.findUniqueOrThrow({ where: { id: rule.id } })).active).toBe(false);
    expect(await ruleCount(a.id)).toBe(0);
  });

  it("a rule changed after it was signed cannot be published or switched on", async () => {
    const w = await world();
    const rule = await saveDraftPaye(w.founder, schedule());
    const rel = await propose(w, rule.id);
    await sign(w, rel.id);
    await db.taxBand.updateMany({ where: { taxRuleId: rule.id, sortOrder: 2 }, data: { rate: 99 } });
    await expect(publishRelease(w.officer, rel.id)).rejects.toThrow(/no longer matches/);
    expect((await db.taxRule.findUniqueOrThrow({ where: { id: rule.id } })).active).toBe(false);
  });

  it("only the permissions that exist today act: a payroll officer cannot save the draft", async () => {
    const w = await world();
    await expect(saveDraftPaye(w.officer, schedule())).rejects.toThrow();
    expect(await ruleCount(w.orgId)).toBe(0);
  });
});
