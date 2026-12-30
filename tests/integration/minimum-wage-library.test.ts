import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { assessRules, requiredKindsFor, type ReleaseFact } from "@/lib/rule-verification";
import { minimumWageFingerprint, type MinimumWageRuleInput } from "@/lib/minimum-wage";
import { enableBureau, onboardClient } from "@/server/services/bureau";
import { RULE_KIND_LABELS, RULE_KINDS, createMinimumWageRule, listReleases, proposeRelease, publishRelease, releasableRules, verifyRelease, withdrawRelease } from "@/server/services/rule-library";
import { minimumWageRuleInForce, minimumWageRuleToInput } from "@/server/services/minimum-wage-rules";
import { statutoryVerification } from "@/server/services/statutory-verification";
import { isolatedOrg, uid } from "../helpers";

/**
 * Bulk onboarding 3b, slice 1b-B (docs/plans/minimum-wage-verified-gate.md): the statutory minimum wage is stored as a rule in the bureau's library, verified by HR and Finance like PAYE, pension
 * and employer contributions, and published to the clients. The gate does NOT require it yet (slice 1b-C): nothing here changes whether a payroll may run. All figures are invented, except that the
 * provisional 70,000 a month from 19 July 2024 is the founder's own (2026-12-10).
 */
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const day = (x: Date | null | undefined) => x?.toISOString().slice(0, 10) ?? null;

async function person(orgId: string, role: Ctx["role"], label: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@minwage.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

const rule = (over: Partial<MinimumWageRuleInput> = {}): MinimumWageRuleInput => ({
  version: "2024.1",
  effectiveFrom: "2024-07-19",
  jurisdiction: "Federal Republic of Nigeria",
  monthlyAmount: "70000",
  stateAmounts: [],
  countedComponents: [],
  componentsConfirmed: true,
  categories: [],
  exemptionsNote: "",
  ...over,
});

/** A bureau with its three older rules, the people who enter, propose and sign, and two clients onboarded before any minimum-wage rule existed. */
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
  return { t, founder, officer, hr, finance, a, b, onboard };
}
type World = Awaited<ReturnType<typeof world>>;

const enter = (w: World, over: Partial<MinimumWageRuleInput> = {}) => createMinimumWageRule(w.officer, rule(over));
const propose = (w: World, ruleId: string) => proposeRelease(w.officer, { kind: "MINIMUM_WAGE", ruleId, summary: "National minimum wage of 70,000 a month", jurisdiction: "Test jurisdiction", category: "All employees", source: "Minimum wage act circular, to be confirmed by the tax adviser" } as never);
const signBoth = async (w: World, id: string) => {
  await verifyRelease(w.hr, id, "Checked the amount and date against the adviser's note");
  return verifyRelease(w.finance, id, "Agrees with the circular the adviser quoted");
};
const clientCopy = (orgId: string) => db.minimumWageRule.findMany({ where: { organizationId: orgId }, include: { stateAmounts: true }, orderBy: { effectiveFrom: "asc" } });

describe("the minimum wage is a kind of rule in the library", () => {
  it("is listed with a label that cannot be mistaken for the PAYE low-earner exemption", () => {
    expect(RULE_KINDS).toContain("MINIMUM_WAGE");
    expect(RULE_KIND_LABELS.MINIMUM_WAGE).toBe("Statutory minimum wage (pay floor)");
    expect(RULE_KIND_LABELS.MINIMUM_WAGE).not.toBe(RULE_KIND_LABELS.TAX);
  });
  it("every company starts with the minimum wage switched ON (nothing reads it yet)", async () => {
    const w = await world();
    for (const id of [w.t.org.id, w.a.id, w.b.id]) expect((await db.organization.findUniqueOrThrow({ where: { id } })).minimumWageApplies).toBe(true);
  });
});

describe("entering a rule in the bureau's own tables", () => {
  it("stores the figure exactly, with the state amounts under their proper names, and audits it", async () => {
    const w = await world();
    const r = await enter(w, { monthlyAmount: "70000.99", stateAmounts: [{ state: " lagos ", monthlyAmount: "85000" }, { state: "KANO", monthlyAmount: "72000.5" }], countedComponents: ["basic", "Housing"], categories: ["guard"], exemptionsNote: "Apprentices are exempt." });
    const row = (await clientCopy(w.t.org.id))[0];
    expect(row.id).toBe(r.id);
    expect(row.monthlyAmount.toFixed(2)).toBe("70000.99");
    expect(row.stateAmounts.map((s) => [s.state, s.monthlyAmount.toFixed(2)]).sort()).toEqual([["Kano", "72000.50"], ["Lagos", "85000.00"]]);
    expect(row.countedComponents).toEqual(["BASIC", "HOUSING"]);
    expect(row.categories).toEqual(["GUARD"]);
    expect(row).toMatchObject({ componentsConfirmed: true, jurisdiction: "Federal Republic of Nigeria", createdByUserId: w.officer.userId });
    expect(day(row.effectiveFrom)).toBe("2024-07-19");
    expect(await db.auditLog.count({ where: { organizationId: w.t.org.id, action: "MINIMUM_WAGE_RULE_CREATE", entityId: r.id } })).toBe(1);
  });
  it("refuses a bad rule in words, and a version label used before", async () => {
    const w = await world();
    await expect(enter(w, { monthlyAmount: "0" })).rejects.toThrow(/monthly amount/i);
    await expect(enter(w, { monthlyAmount: "70000.001" })).rejects.toThrow(/monthly amount/i);
    await expect(enter(w, { effectiveFrom: "2024-02-30" })).rejects.toThrow(/start date/i);
    await expect(enter(w, { stateAmounts: [{ state: "Atlantis", monthlyAmount: "80000" }] })).rejects.toThrow(/Atlantis/);
    expect(await db.minimumWageRule.count({ where: { organizationId: w.t.org.id } })).toBe(0);
    await enter(w);
    await expect(enter(w, { effectiveFrom: "2026-07-01" })).rejects.toThrow(/version/i);
  });
  it("needs the right to manage rules, and belongs to a bureau", async () => {
    const w = await world();
    await expect(createMinimumWageRule(w.hr, rule())).rejects.toThrow(/permission/);
    const plain = await isolatedOrg();
    const plainAdmin = await person(plain.org.id, "COMPANY_ADMIN", "plain");
    await expect(createMinimumWageRule(plainAdmin, rule())).rejects.toThrow(/payroll bureau/i);
    expect(await db.minimumWageRule.count({ where: { organizationId: plain.org.id } })).toBe(0);
  });
  it("a new version ends the open one the day before; one that does not start later is refused", async () => {
    const w = await world();
    const v1 = await enter(w);
    await expect(enter(w, { version: "2024.0", effectiveFrom: "2024-07-19" })).rejects.toThrow(/open minimum wage rule/i);
    await enter(w, { version: "2026.1", effectiveFrom: "2026-07-01", monthlyAmount: "80000" });
    const rows = await clientCopy(w.t.org.id);
    expect(rows.map((r) => [r.version, day(r.effectiveFrom), day(r.effectiveTo)])).toEqual([["2024.1", "2024-07-19", "2026-06-30"], ["2026.1", "2026-07-01", null]]);
    expect(rows[0].id).toBe(v1.id);
  });
});

describe("a client cannot enter or change the rule", () => {
  it("is refused at once, saying who publishes it, and nothing is stored", async () => {
    const w = await world();
    const clientUser = await person(w.a.id, "PAYROLL_ADMIN", "clientuser");
    await expect(createMinimumWageRule(clientUser, rule())).rejects.toThrow(/published by .* from its rule library/i);
    expect(await db.minimumWageRule.count({ where: { organizationId: w.a.id } })).toBe(0);
  });
});

describe("the rule is verified by HR and Finance, like every other kind", () => {
  it("is offered for release, and the release pins exactly what the rule says", async () => {
    const w = await world();
    const r = await enter(w, { stateAmounts: [{ state: "Lagos", monthlyAmount: "85000" }] });
    expect((await releasableRules(w.officer)).find((x) => x.id === r.id)).toMatchObject({ kind: "MINIMUM_WAGE", label: expect.stringMatching(/minimum wage/i) });
    await expect(proposeRelease(w.officer, { kind: "MINIMUM_WAGE", ruleId: r.id, summary: "short", jurisdiction: "Test jurisdiction", category: "All employees", source: "x" } as never)).rejects.toThrow();
    const rel = await propose(w, r.id);
    expect(rel).toMatchObject({ kind: "MINIMUM_WAGE", status: "PROPOSED", version: "2024.1" });
    expect(rel.checksum).toBe(minimumWageFingerprint(rule({ stateAmounts: [{ state: "Lagos", monthlyAmount: "85000" }] })));
    await expect(propose(w, r.id)).rejects.toThrow(/already has a release/);
    expect((await releasableRules(w.officer)).some((x) => x.id === r.id)).toBe(false);
  });
  it("needs one signature from HR and one from Finance, never the proposer, nobody twice", async () => {
    const w = await world();
    const rel = await propose(w, (await enter(w)).id);
    await expect(verifyRelease(w.officer, rel.id, "I proposed it myself and checked")).rejects.toThrow();
    await expect(verifyRelease(w.hr, rel.id, "short")).rejects.toThrow(/at least 10/);
    expect(await verifyRelease(w.hr, rel.id, "Checked the amount and date against the adviser's note")).toEqual({ verified: false });
    await expect(verifyRelease(w.hr, rel.id, "Checked again just to be sure")).rejects.toThrow(/already verified/);
    expect(await verifyRelease(w.finance, rel.id, "Agrees with the circular the adviser quoted")).toEqual({ verified: true });
    expect((await db.ruleRelease.findUniqueOrThrow({ where: { id: rel.id } })).status).toBe("VERIFIED");
  });
  it("cannot be signed while the pay components that count are unconfirmed (the founder's answer), and signs once they are", async () => {
    const w = await world();
    const unconfirmed = await enter(w, { componentsConfirmed: false });
    const rel = await propose(w, unconfirmed.id);
    await expect(verifyRelease(w.hr, rel.id, "Checked the amount and date against the adviser's note")).rejects.toThrow(/components/i);
    expect(await db.ruleVerification.count({ where: { releaseId: rel.id } })).toBe(0);
    await withdrawRelease(w.officer, rel.id, "Components not confirmed yet, entering a confirmed version");
    const confirmed = await enter(w, { version: "2024.2", effectiveFrom: "2024-07-20", componentsConfirmed: true, countedComponents: ["BASIC", "HOUSING"] });
    const rel2 = await propose(w, confirmed.id);
    expect((await signBoth(w, rel2.id)).verified).toBe(true);
  });
  it("a figure changed after HR signed cannot be signed by Finance", async () => {
    const w = await world();
    const r = await enter(w);
    const rel = await propose(w, r.id);
    await verifyRelease(w.hr, rel.id, "Checked the amount and date against the adviser's note");
    await db.minimumWageRule.update({ where: { id: r.id }, data: { monthlyAmount: "70000.01" } });
    await expect(verifyRelease(w.finance, rel.id, "Agrees with the circular the adviser quoted")).rejects.toThrow(/no longer matches/);
    expect((await db.ruleRelease.findUniqueOrThrow({ where: { id: rel.id } })).status).toBe("PROPOSED");
  });
  it("a figure changed after both signed cannot be published", async () => {
    const w = await world();
    const r = await enter(w);
    const rel = await propose(w, r.id);
    await signBoth(w, rel.id);
    await db.minimumWageRule.update({ where: { id: r.id }, data: { monthlyAmount: "70001.00" } });
    await expect(publishRelease(w.officer, rel.id)).rejects.toThrow(/no longer matches/);
    expect(await clientCopy(w.a.id)).toHaveLength(0);
  });
  it("a state amount or a counted component changed after proposing is also caught", async () => {
    const w = await world();
    const r = await enter(w, { stateAmounts: [{ state: "Lagos", monthlyAmount: "85000" }], countedComponents: ["BASIC"] });
    const rel = await propose(w, r.id);
    await db.minimumWageStateAmount.updateMany({ where: { ruleId: r.id }, data: { monthlyAmount: "85000.01" } });
    await expect(verifyRelease(w.hr, rel.id, "Checked the amount and date against the adviser's note")).rejects.toThrow(/no longer matches/);
    await db.minimumWageStateAmount.updateMany({ where: { ruleId: r.id }, data: { monthlyAmount: "85000" } });
    await db.minimumWageRule.update({ where: { id: r.id }, data: { countedComponents: ["BASIC", "HOUSING"] } });
    await expect(verifyRelease(w.hr, rel.id, "Checked the amount and date against the adviser's note")).rejects.toThrow(/no longer matches/);
  });
  it("a withdrawn release is not published, and an unsigned one is not either", async () => {
    const w = await world();
    const rel = await propose(w, (await enter(w)).id);
    await expect(publishRelease(w.officer, rel.id)).rejects.toThrow(/verified by both HR and Finance/);
    await withdrawRelease(w.officer, rel.id, "Entered the wrong figure, will propose again");
    await expect(publishRelease(w.officer, rel.id)).rejects.toThrow(/verified by both HR and Finance/);
    expect(await clientCopy(w.a.id)).toHaveLength(0);
  });
});

describe("publishing puts an exact copy in each client's own tables", () => {
  const full = (): Partial<MinimumWageRuleInput> => ({ monthlyAmount: "70000.99", stateAmounts: [{ state: "Lagos", monthlyAmount: "85000" }], countedComponents: ["BASIC", "HOUSING"], categories: ["GUARD"], exemptionsNote: "Apprentices are exempt." });

  it("copies the rule, its state amounts and its settings to every client, each its own, and audits each", async () => {
    const w = await world();
    const r = await enter(w, full());
    const rel = await propose(w, r.id);
    await signBoth(w, rel.id);
    const out = await publishRelease(w.officer, rel.id);
    expect(out.map((o) => o.outcome)).toEqual(["PUBLISHED", "PUBLISHED"]);
    for (const c of [w.a, w.b]) {
      const [copy] = await clientCopy(c.id);
      expect(copy.id).not.toBe(r.id);
      expect(copy).toMatchObject({ organizationId: c.id, version: "2024.1", jurisdiction: "Federal Republic of Nigeria", componentsConfirmed: true, exemptionsNote: "Apprentices are exempt." });
      expect(copy.monthlyAmount.toFixed(2)).toBe("70000.99");
      expect(copy.stateAmounts.map((s) => [s.state, s.monthlyAmount.toFixed(2)])).toEqual([["Lagos", "85000.00"]]);
      expect(copy.countedComponents).toEqual(["BASIC", "HOUSING"]);
      expect(copy.categories).toEqual(["GUARD"]);
      expect(minimumWageFingerprint(minimumWageRuleToInput(copy))).toBe(rel.checksum);
      expect(await db.auditLog.count({ where: { organizationId: c.id, action: "RULE_PUBLISHED", entityId: rel.id } })).toBe(1);
    }
    expect((await clientCopy(w.a.id))[0].id).not.toBe((await clientCopy(w.b.id))[0].id);
    await expect(publishRelease(w.officer, rel.id)).rejects.toThrow(/already has this release/);
  });
  it("a later version ends the client's open one the day before and keeps the history", async () => {
    const w = await world();
    const rel1 = await propose(w, (await enter(w)).id);
    await signBoth(w, rel1.id);
    await publishRelease(w.officer, rel1.id);
    const rel2 = await propose(w, (await enter(w, { version: "2026.1", effectiveFrom: "2026-07-01", monthlyAmount: "80000" })).id);
    await signBoth(w, rel2.id);
    await publishRelease(w.officer, rel2.id);
    const rows = await clientCopy(w.a.id);
    expect(rows.map((r) => [r.version, day(r.effectiveFrom), day(r.effectiveTo), r.monthlyAmount.toFixed(2)])).toEqual([
      ["2024.1", "2024-07-19", "2026-06-30", "70000.00"],
      ["2026.1", "2026-07-01", null, "80000.00"],
    ]);
  });
  it("a client that already has a later rule of its own is reported and left alone, and the others still get it", async () => {
    const w = await world();
    await db.minimumWageRule.create({ data: { organizationId: w.a.id, version: "own", monthlyAmount: "90000", effectiveFrom: d("2025-01-01"), createdBy: "test" } });
    const rel = await propose(w, (await enter(w)).id);
    await signBoth(w, rel.id);
    const out = await publishRelease(w.officer, rel.id);
    expect(out.find((o) => o.clientId === w.a.id)).toMatchObject({ outcome: "FAILED", message: expect.stringMatching(/open minimum wage rule/i) });
    expect(out.find((o) => o.clientId === w.b.id)?.outcome).toBe("PUBLISHED");
    expect(await clientCopy(w.a.id)).toHaveLength(1);
  });
  it("one client's copy is never visible from another (tenant isolation)", async () => {
    const w = await world();
    const rel = await propose(w, (await enter(w)).id);
    await signBoth(w, rel.id);
    await publishRelease(w.officer, rel.id, [w.a.id]);
    expect(await clientCopy(w.a.id)).toHaveLength(1);
    expect(await clientCopy(w.b.id)).toHaveLength(0);
    expect(await minimumWageRuleInForce(db, w.a.id, d("2025-01-01"))).not.toBeNull();
    expect(await minimumWageRuleInForce(db, w.b.id, d("2025-01-01"))).toBeNull();
    const stranger = await isolatedOrg();
    expect(await minimumWageRuleInForce(db, stranger.org.id, d("2025-01-01"))).toBeNull();
    expect((await listReleases(w.officer)).filter((r) => r.kind === "MINIMUM_WAGE")).toHaveLength(1);
  });
  it("a client onboarded later starts with the published rule, and never with one that was only proposed or is dated ahead", async () => {
    const w = await world();
    const published = await enter(w);
    const rel = await propose(w, published.id);
    await signBoth(w, rel.id);
    await publishRelease(w.officer, rel.id);
    const proposedOnly = await enter(w, { version: "2099.1", effectiveFrom: "2099-01-01", monthlyAmount: "999999" });
    await propose(w, proposedOnly.id);
    const c = await w.onboard("Client C");
    const rows = await clientCopy(c.id);
    expect(rows.map((r) => r.version)).toEqual(["2024.1"]);
    expect(rows[0].monthlyAmount.toFixed(2)).toBe("70000.00");
  });
});

describe("which rule is in force for a company on a date", () => {
  it("the last day of a version counts, and nothing is in force before the first starts", async () => {
    const w = await world();
    await enter(w);
    await enter(w, { version: "2026.1", effectiveFrom: "2026-07-01", monthlyAmount: "80000" });
    const at = async (s: string) => (await minimumWageRuleInForce(db, w.t.org.id, d(s)))?.version ?? null;
    expect(await at("2024-07-18")).toBeNull();
    expect(await at("2024-07-19")).toBe("2024.1");
    expect(await at("2026-06-30")).toBe("2024.1");
    expect(await at("2026-07-01")).toBe("2026.1");
    expect(await at("2030-01-01")).toBe("2026.1");
  });
});

describe("what the verification check says about a client's copy (the gate will use this in slice 1b-C)", () => {
  const facts = async (bureauId: string): Promise<ReleaseFact[]> =>
    (await db.ruleRelease.findMany({ where: { bureauOrganizationId: bureauId, kind: "MINIMUM_WAGE" }, include: { verifications: true } })).map((r) => ({
      kind: r.kind, version: r.version, checksum: r.checksum, status: r.status,
      signatures: r.verifications.map((v) => ({ slot: v.slot, name: v.verifierName, at: v.createdAt, checksum: v.checksum })),
    }));
  const inForce = async (orgId: string) => {
    const row = (await minimumWageRuleInForce(db, orgId, d("2025-01-01")))!;
    return { MINIMUM_WAGE: { kind: "MINIMUM_WAGE" as const, label: `Minimum wage v${row.version}`, version: row.version, fingerprint: minimumWageFingerprint(minimumWageRuleToInput(row)) } };
  };

  it("a published, signed copy is verified; the same copy edited by hand is not; one never signed is not", async () => {
    const w = await world();
    const rel = await propose(w, (await enter(w)).id);
    const kinds = requiredKindsFor({ minimumWageApplies: true }).filter((k) => k === "MINIMUM_WAGE");
    await signBoth(w, rel.id);
    await publishRelease(w.officer, rel.id);
    const [v] = assessRules(await inForce(w.a.id), await facts(w.t.org.id), kinds);
    expect(v).toMatchObject({ kind: "MINIMUM_WAGE", verified: true });
    expect(v.signedBy.map((s) => s.slot)).toEqual(["HR", "FINANCE"]);
    await db.minimumWageRule.updateMany({ where: { organizationId: w.a.id }, data: { monthlyAmount: "60000" } });
    const [edited] = assessRules(await inForce(w.a.id), await facts(w.t.org.id), kinds);
    expect(edited.verified).toBe(false);
    expect(edited.reason).toMatch(/changed since it was verified/i);
  });
});

// DELIBERATE CHANGE in slice 1b-C (docs/plans/minimum-wage-gate-1b-c.md). In slice 1b-B this test said the gate looked at PAYE, pension and employer contributions only, so that nothing about payroll changed
// before the founder's go. The founder's go for 1b-C was given on 2026-12-16, so the same fixture now proves the opposite: the gate asks for the minimum wage too, and an unverified one is a verdict against it.
// The full behaviour is tested in minimum-wage-gate.test.ts.
describe("the payroll gate asks for the minimum wage from slice 1b-C", () => {
  it("an unverified minimum wage in force is the fourth verdict, and it is not verified", async () => {
    const w = await world();
    await enter(w);
    const out = await statutoryVerification(db, w.a.id, d("2026-11-30"));
    expect(out.bureauClient).toBe(true);
    expect(out.verdicts.map((v) => v.kind)).toEqual(["TAX", "PENSION", "EMPLOYER_COST", "MINIMUM_WAGE"]);
    expect(out.verdicts.find((v) => v.kind === "MINIMUM_WAGE")).toMatchObject({ verified: false });
  });
});
