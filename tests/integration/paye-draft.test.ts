import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { d } from "@/lib/dates";
import { createTaxRuleVersion, copyStatutoryRules, taxRuleFor } from "@/server/services/statutory";
import { startingRuleIds } from "@/server/services/rule-library";
import { payrollSetupStatus } from "@/server/services/payroll-setup";
import { isolatedOrg, uid } from "../helpers";

/**
 * A FIRST PAYE RULE SAVED AS A DRAFT (docs/plans/first-paye-setup.md, slice 1): created switched off, so the payroll cannot use it, and never handed to a new client.
 * Every figure is invented. Each test runs in its own company.
 */
async function actor(orgId: string, role: Ctx["role"], tag: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `draft.${role.toLowerCase()}.${tag}@draft.test`.toLowerCase(), name: `Draft ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}
async function company(withRules: boolean) {
  const t = await isolatedOrg();
  if (withRules) {
    const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
    await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
  }
  const tag = uid();
  return { orgId: t.org.id, admin: await actor(t.org.id, "COMPANY_ADMIN", tag), payroll: await actor(t.org.id, "PAYROLL_ADMIN", tag) };
}
const rule = (over: Record<string, unknown> = {}) => ({ code: "DRAFT-PAYE", name: "Invented draft schedule", version: "D1", legalBasis: "Invented source", effectiveFrom: "2087-01-01", bands: [{ lowerBound: 0, upperBound: 100_000, rate: 5 }, { lowerBound: 100_000, upperBound: null, rate: 10 }], reliefs: [], exemptions: [], ...over });
const JULY_END = d("2087-07-31");

describe("a draft PAYE rule", () => {
  it("is created switched off and audited as a draft", async () => {
    const { orgId, admin } = await company(false);
    const r = await createTaxRuleVersion(admin, rule({ draft: true }));
    expect(r.active).toBe(false);
    const audit = await db.auditLog.findFirstOrThrow({ where: { organizationId: orgId, action: "TAX_CONFIGURATION_CHANGE", entityId: r.id } });
    expect(JSON.stringify(audit.newValue)).toContain('"draft":true');
  });

  it("is ignored by the payroll's own lookup, and the setup check says every version is switched off", async () => {
    const { orgId, payroll, admin } = await company(false);
    await createTaxRuleVersion(admin, rule({ draft: true }));
    await expect(taxRuleFor(db, orgId, JULY_END)).rejects.toThrow(/No active PAYE tax rule/);
    const tax = (await payrollSetupStatus(payroll, JULY_END)).items.find((i) => i.kind === "TAX")!;
    expect(tax.state).toBe("INACTIVE");
  });

  it("without the draft option the rule is switched on, as before", async () => {
    const { orgId, admin } = await company(false);
    const r = await createTaxRuleVersion(admin, rule());
    expect(r.active).toBe(true);
    await expect(taxRuleFor(db, orgId, d("2087-07-31"))).resolves.toBeTruthy();
  });

  it("is only for a company with no active PAYE rule", async () => {
    const { orgId, admin } = await company(true);
    const before = await db.taxRule.count({ where: { organizationId: orgId } });
    await expect(createTaxRuleVersion(admin, rule({ draft: true, effectiveFrom: "2087-01-01" }))).rejects.toThrow(/first PAYE rule/);
    expect(await db.taxRule.count({ where: { organizationId: orgId } })).toBe(before);
  });

  it("cannot be combined with an end date (a gap fill is not a first rule)", async () => {
    const { admin } = await company(false);
    await expect(createTaxRuleVersion(admin, rule({ draft: true, effectiveTo: "2087-06-30" }))).rejects.toThrow(/first PAYE rule/);
  });

  it("needs the settings permission: a payroll officer is refused and nothing is written", async () => {
    const { orgId, payroll } = await company(false);
    await expect(createTaxRuleVersion(payroll, rule({ draft: true }))).rejects.toThrow();
    expect(await db.taxRule.count({ where: { organizationId: orgId } })).toBe(0);
  });

  it("is refused for a bureau client: its PAYE rules are the bureau's to publish", async () => {
    const bureau = await company(false);
    const client = await company(false);
    await db.organization.update({ where: { id: bureau.orgId }, data: { isBureau: true } });
    await db.organization.update({ where: { id: client.orgId }, data: { bureauOrganizationId: bureau.orgId } });
    await expect(createTaxRuleVersion(client.admin, rule({ draft: true }))).rejects.toThrow(/published by/);
    expect(await db.taxRule.count({ where: { organizationId: client.orgId } })).toBe(0);
  });
});

describe("what a new client receives from the bureau", () => {
  const ids = (orgId: string) => db.$transaction((tx) => startingRuleIds(tx, orgId));
  it("includes a started PAYE rule that is switched on, and never a draft", async () => {
    const { orgId, admin } = await company(false);
    const live = await createTaxRuleVersion(admin, rule({ version: "LIVE", effectiveFrom: "2020-01-01" }));
    const dr = await db.taxRule.create({ data: { organizationId: orgId, code: "DRAFT-PAYE", name: "Invented draft", version: "DR", effectiveFrom: d("2020-01-01"), active: false } });
    const got = await ids(orgId);
    expect(got.has(live.id)).toBe(true);
    expect(got.has(dr.id)).toBe(false);
  });
});
