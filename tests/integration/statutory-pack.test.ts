import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { activatePackDraft, listPackDrafts, loadNigeria2026Pack } from "@/server/services/statutory-pack";
import { employerCostRuleFor, payrollRuleFor, pensionRuleFor, taxRuleFor } from "@/server/services/statutory";
import { isolatedOrg } from "../helpers";

/**
 * The Nigeria 2026 starter pack (docs/plans/nigeria-2026-draft-pack.md). Founder's decision 2026-12-15: seed as DRAFT and UNVERIFIED; never activate on company creation; activation only through
 * the authorised verification workflow, after checking requirements and effective dates; the 30-day basis, 1.5 times and one-third cap are proposals, never hard-coded.
 */
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const verified = { verifiedBy: "Tax Adviser Ltd", verifiedOn: "2026-12-10", source: "Nigeria Tax Act 2025, Sixth Schedule, adviser's schedule of 10 Dec 2026" };
const ruleCounts = async (orgId: string) => ({
  tax: await db.taxRule.count({ where: { organizationId: orgId } }),
  pension: await db.pensionRule.count({ where: { organizationId: orgId } }),
  payroll: await db.payrollRule.count({ where: { organizationId: orgId } }),
  employer: await db.employerCostRule.count({ where: { organizationId: orgId } }),
});

describe("loading the pack", () => {
  it("stages four labelled drafts for this company only, creates no rule, and no payroll lookup can find anything", async () => {
    const t = await isolatedOrg();
    const other = await isolatedOrg();
    const admin = t.ctx("COMPANY_ADMIN");
    const out = await loadNigeria2026Pack(admin);
    expect(out.created.sort()).toEqual(["EMPLOYER_COST", "PAYROLL", "PENSION", "TAX"]);
    const rows = await db.statutoryPackDraft.findMany({ where: { organizationId: t.org.id } });
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(r).toMatchObject({ status: "DRAFT", verifiedBy: null, verifiedOn: null, verifiedSource: null, activatedRuleId: null, loadedBy: admin.name });
    expect(await ruleCounts(t.org.id)).toEqual({ tax: 0, pension: 0, payroll: 0, employer: 0 });
    // a payroll for any date in 2026 still finds no rule: a draft decides nothing
    for (const lookup of [taxRuleFor, pensionRuleFor, payrollRuleFor, employerCostRuleFor]) await expect(lookup(db, t.org.id, d("2026-06-30"))).rejects.toThrow(/No .* (rule|PAYE).* configured|No active PAYE/i);
    expect(await db.statutoryPackDraft.count({ where: { organizationId: other.org.id } })).toBe(0);
    const audit = await db.auditLog.findMany({ where: { organizationId: t.org.id, action: "STATUTORY_PACK_LOADED" } });
    expect(audit).toHaveLength(1);
  });

  it("is safe to run twice: nothing is added or changed the second time", async () => {
    const t = await isolatedOrg();
    const admin = t.ctx("COMPANY_ADMIN");
    await loadNigeria2026Pack(admin);
    const before = await db.statutoryPackDraft.findMany({ where: { organizationId: t.org.id }, orderBy: { kind: "asc" } });
    const again = await loadNigeria2026Pack(admin);
    expect(again.created).toEqual([]);
    expect(again.alreadyLoaded).toHaveLength(4);
    expect(await db.statutoryPackDraft.findMany({ where: { organizationId: t.org.id }, orderBy: { kind: "asc" } })).toEqual(before);
    expect(await db.auditLog.count({ where: { organizationId: t.org.id, action: "STATUTORY_PACK_LOADED" } })).toBe(1);
  });

  it("needs the settings permission, and is not for a client of a bureau", async () => {
    const t = await isolatedOrg();
    for (const role of ["AUDITOR", "EMPLOYEE", "HR_ADMIN"] as const) await expect(loadNigeria2026Pack(t.ctx(role)), role).rejects.toThrow(/permission/);
    const bureau = await isolatedOrg();
    await db.organization.update({ where: { id: bureau.org.id }, data: { isBureau: true } });
    await db.organization.update({ where: { id: t.org.id }, data: { bureauOrganizationId: bureau.org.id } });
    await expect(loadNigeria2026Pack(t.ctx("COMPANY_ADMIN"))).rejects.toThrow(/published by .* from its rule library/);
    expect(await db.statutoryPackDraft.count({ where: { organizationId: t.org.id } })).toBe(0);
  });

  it("lists the drafts with their sources and what activating would change", async () => {
    const t = await isolatedOrg();
    await db.pensionRule.create({ data: { organizationId: t.org.id, version: "OLD", employeeRate: 8, employerRate: 10, pensionableCodes: ["BASIC"], effectiveFrom: d("2020-01-01") } });
    await loadNigeria2026Pack(t.ctx("COMPANY_ADMIN"));
    const rows = await listPackDrafts(t.ctx("PAYROLL_ADMIN"));
    expect(rows.map((r) => r.kind)).toEqual(["TAX", "PENSION", "PAYROLL", "EMPLOYER_COST"]);
    expect(rows.find((r) => r.kind === "PENSION")!.wouldEndDate).toEqual([{ label: "pension rule version OLD", from: "2020-01-01" }]);
    expect(rows.find((r) => r.kind === "TAX")!.draft.figures.length).toBeGreaterThan(6);
    await expect(listPackDrafts(t.ctx("EMPLOYEE"))).rejects.toThrow(/permission/);
  });
});

describe("activating a draft", () => {
  it("asks who checked, when and against what, then creates the rule through the existing creator and records it", async () => {
    const t = await isolatedOrg();
    const admin = t.ctx("COMPANY_ADMIN");
    await loadNigeria2026Pack(admin);
    await expect(activatePackDraft(admin, { kind: "PENSION", verifiedBy: "", verifiedOn: "2026-12-10", source: verified.source })).rejects.toThrow();
    await expect(activatePackDraft(admin, { kind: "PENSION", ...verified, source: "ok" })).rejects.toThrow();
    await expect(activatePackDraft(admin, { kind: "PENSION", ...verified, verifiedOn: "2999-01-01" })).rejects.toThrow(/future/);
    expect((await ruleCounts(t.org.id)).pension).toBe(0);
    const out = await activatePackDraft(admin, { kind: "PENSION", ...verified });
    const rule = await db.pensionRule.findUniqueOrThrow({ where: { id: out.ruleId } });
    expect({ e: Number(rule.employeeRate), r: Number(rule.employerRate), from: rule.effectiveFrom }).toEqual({ e: 8, r: 10, from: d("2026-01-01") });
    expect((await pensionRuleFor(db, t.org.id, d("2026-06-30"))).version).toBe("2026.1-STARTER");
    const row = await db.statutoryPackDraft.findFirstOrThrow({ where: { organizationId: t.org.id, kind: "PENSION" } });
    expect(row).toMatchObject({ status: "ACTIVATED", verifiedBy: verified.verifiedBy, verifiedSource: verified.source, activatedRuleId: out.ruleId, activatedByUserId: admin.userId });
    expect(row.verifiedOn).toEqual(d("2026-12-10"));
    const audit = await db.auditLog.findMany({ where: { organizationId: t.org.id, action: "STATUTORY_PACK_ACTIVATED" } });
    expect(audit).toHaveLength(1);
    expect(audit[0].newValue).toMatchObject({ kind: "PENSION", ruleId: out.ruleId, verifiedBy: verified.verifiedBy });
    await expect(activatePackDraft(admin, { kind: "PENSION", ...verified })).rejects.toThrow(/already been used/);
    await expect(activatePackDraft(t.ctx("AUDITOR"), { kind: "EMPLOYER_COST", ...verified })).rejects.toThrow(/permission/);
  });

  it("refuses to end-date a rule in force until the person confirms it, then end-dates it the day before", async () => {
    const t = await isolatedOrg();
    const admin = t.ctx("COMPANY_ADMIN");
    const old = await db.pensionRule.create({ data: { organizationId: t.org.id, version: "OLD", employeeRate: 8, employerRate: 10, pensionableCodes: ["BASIC"], effectiveFrom: d("2020-01-01") } });
    await loadNigeria2026Pack(admin);
    await expect(activatePackDraft(admin, { kind: "PENSION", ...verified })).rejects.toThrow(/ends the pension rule version OLD.*2020-01-01.*the day before 2026-01-01/);
    expect((await db.pensionRule.findUniqueOrThrow({ where: { id: old.id } })).effectiveTo).toBeNull();
    expect((await db.statutoryPackDraft.findFirstOrThrow({ where: { organizationId: t.org.id, kind: "PENSION" } })).status).toBe("DRAFT");
    await activatePackDraft(admin, { kind: "PENSION", ...verified, confirmEndDates: true });
    expect((await db.pensionRule.findUniqueOrThrow({ where: { id: old.id } })).effectiveTo).toEqual(d("2025-12-31"));
  });

  it("creates the employer-cost rule with every loading the pack does not support at an explicit 0", async () => {
    const t = await isolatedOrg();
    const admin = t.ctx("COMPANY_ADMIN");
    await loadNigeria2026Pack(admin);
    const out = await activatePackDraft(admin, { kind: "EMPLOYER_COST", ...verified });
    const r = await db.employerCostRule.findUniqueOrThrow({ where: { id: out.ruleId } });
    expect([r.itfPct, r.nsitfPct, r.nhfMedicalPct, r.insurancePct, r.uniformKitsPct, r.recruitmentTrainingPct, r.leaveRelieverPct, r.outsourcingLeaveAllowancePct].map(Number)).toEqual([1, 1, 0, 0, 0, 0, 0, 0]);
  });

  it("treats the payroll rule's values as proposals: they must be confirmed and the commercial figures typed", async () => {
    const t = await isolatedOrg();
    const admin = t.ctx("COMPANY_ADMIN");
    await loadNigeria2026Pack(admin);
    const entries = { defaultOperativeSharePct: 55, maxOvertimeHoursPerMonth: 40, backOfficeChargePct: 12 };
    await expect(activatePackDraft(admin, { kind: "PAYROLL", ...verified, entries })).rejects.toThrow(/proposals/);
    await expect(activatePackDraft(admin, { kind: "PAYROLL", ...verified, confirmProposals: true, entries: { ...entries, backOfficeChargePct: "" } })).rejects.toThrow(/Enter Back-office charge/);
    await expect(activatePackDraft(admin, { kind: "PAYROLL", ...verified, confirmProposals: true })).rejects.toThrow(/Enter /);
    await expect(activatePackDraft(admin, { kind: "PAYROLL", ...verified, confirmProposals: true, entries: { ...entries, maxOvertimeHoursPerMonth: "abc" } })).rejects.toThrow(/Enter Most overtime hours/);
    await expect(activatePackDraft(admin, { kind: "PAYROLL", ...verified, confirmProposals: true, entries: { ...entries, defaultOperativeSharePct: -5 } })).rejects.toThrow(/Enter Operative share/);
    expect((await ruleCounts(t.org.id)).payroll).toBe(0);
    const out = await activatePackDraft(admin, { kind: "PAYROLL", ...verified, confirmProposals: true, entries });
    const r = await db.payrollRule.findUniqueOrThrow({ where: { id: out.ruleId } });
    expect({ basis: r.prorationBasis, ot: Number(r.overtimeMultiplier), cap: Number(r.maxDeductionPctOfGross), hrs: Number(r.standardHoursPerDay), share: Number(r.defaultOperativeSharePct), max: Number(r.maxOvertimeHoursPerMonth), back: Number(r.backOfficeChargePct) }).toEqual({ basis: "FIXED_30", ot: 1.5, cap: 33.33, hrs: 8, share: 55, max: 40, back: 12 });
  });

  it("PAYE: refused for a company that is not a bureau; for a bureau it saves a SWITCHED-OFF draft that no payroll can use", async () => {
    const plain = await isolatedOrg();
    await loadNigeria2026Pack(plain.ctx("COMPANY_ADMIN"));
    await expect(activatePackDraft(plain.ctx("COMPANY_ADMIN"), { kind: "TAX", ...verified })).rejects.toThrow(/neither a bureau nor a bureau's client/);
    expect((await ruleCounts(plain.org.id)).tax).toBe(0);

    const t = await isolatedOrg();
    await db.organization.update({ where: { id: t.org.id }, data: { isBureau: true } });
    const admin = t.ctx("COMPANY_ADMIN");
    await loadNigeria2026Pack(admin);
    const out = await activatePackDraft(admin, { kind: "TAX", ...verified });
    expect(out.goesLiveOnlyAfterLibraryVerification).toBe(true);
    const rule = await db.taxRule.findUniqueOrThrow({ where: { id: out.ruleId }, include: { bands: { orderBy: { sortOrder: "asc" } }, exemptions: true } });
    expect(rule.active).toBe(false);
    expect(rule.bands).toHaveLength(6);
    expect(rule.payeDueDay).toBeNull();
    expect(rule.exemptions.map((e) => Number(e.annualGrossCeiling))).toEqual([840000]);
    const reliefs = await db.taxRelief.findMany({ where: { taxRuleId: out.ruleId }, orderBy: { code: "asc" } });
    expect(reliefs.map((r) => ({ code: r.code, type: r.type, rate: r.rate === null ? null : Number(r.rate), cap: r.cap === null ? null : Number(r.cap) }))).toEqual([
      { code: "PENSION", type: "EMPLOYEE_PENSION", rate: null, cap: null },
      { code: "RENT", type: "PERCENT_OF_RENT_CAPPED", rate: 20, cap: 500000 },
    ]);
    await expect(taxRuleFor(db, t.org.id, d("2026-06-30"))).rejects.toThrow(/No active PAYE/);
  });
});

describe("the database", () => {
  it("never records a verified draft without who, when, source and rule, nor an unverified one with them", async () => {
    const t = await isolatedOrg();
    await loadNigeria2026Pack(t.ctx("COMPANY_ADMIN"));
    const row = await db.statutoryPackDraft.findFirstOrThrow({ where: { organizationId: t.org.id, kind: "PENSION" } });
    await expect(db.statutoryPackDraft.update({ where: { id: row.id }, data: { status: "ACTIVATED" } })).rejects.toThrow();
    await expect(db.statutoryPackDraft.update({ where: { id: row.id }, data: { verifiedBy: "Someone" } })).rejects.toThrow();
    await expect(db.statutoryPackDraft.update({ where: { id: row.id }, data: { status: "SOMETHING" } })).rejects.toThrow();
  });
});
