import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { INDUSTRY_TEMPLATES, templateByKey } from "@/lib/industry-templates";
import { applyIndustryTemplate, industryTemplatePlans } from "@/server/services/industry-templates";
import { isolatedOrg } from "../helpers";

/**
 * INDUSTRY STARTER LISTS (docs/plans/industry-templates.md): add a line of work's usual job categories in one step. Labels only; nothing existing is changed; the second time adds nothing; one audit
 * entry says what was added and what was skipped; only someone who may manage employees can add them; another company is never touched. Invented data only.
 */
const cats = (orgId: string) => db.employeeCategory.findMany({ where: { organizationId: orgId }, orderBy: { code: "asc" } });
const audits = (orgId: string) => db.auditLog.findMany({ where: { organizationId: orgId, action: "CATEGORY_TEMPLATE_APPLY" } });
const fresh = async () => {
  const t = await isolatedOrg();
  await db.employeeCategory.deleteMany({ where: { organizationId: t.org.id } }); // isolatedOrg adds two of its own
  return t;
};

describe("adding a starter list", () => {
  it("adds every category of the list, as ordinary categories of this company, and says so in the audit log", async () => {
    const t = await fresh();
    const hr = t.ctx("HR_ADMIN");
    const r = await applyIndustryTemplate(hr, "CLEANING");
    const list = templateByKey("CLEANING")!;
    expect(r.added.map((c) => c.code).sort()).toEqual(list.categories.map((c) => c.code).sort());
    expect(r.skipped).toEqual([]);
    const rows = await cats(t.org.id);
    expect(rows.map((c) => c.code).sort()).toEqual(list.categories.map((c) => c.code).sort());
    expect(rows.every((c) => c.organizationId === t.org.id)).toBe(true);
    // each category carries the list's own name and description, so it reads properly on the categories page
    for (const c of list.categories) expect(rows.find((r) => r.code === c.code)).toMatchObject({ name: c.name, description: c.description });
    const a = await audits(t.org.id);
    expect(a).toHaveLength(1);
    expect(JSON.stringify(a[0].newValue)).toMatch(/CLEANING/);
    expect(JSON.stringify(a[0].newValue)).toMatch(/CLEANER/);
  });

  it("adds nothing the second time", async () => {
    const t = await fresh();
    const hr = t.ctx("HR_ADMIN");
    await applyIndustryTemplate(hr, "DRIVERS");
    const again = await applyIndustryTemplate(hr, "DRIVERS");
    expect(again.added).toEqual([]);
    expect(again.skipped).toHaveLength(templateByKey("DRIVERS")!.categories.length);
    expect((await cats(t.org.id)).length).toBe(templateByKey("DRIVERS")!.categories.length);
  });

  it("never changes a category that is already there, and skips one with the same code or the same name", async () => {
    const t = await fresh();
    const mine = await db.employeeCategory.create({ data: { organizationId: t.org.id, code: "GUARD", name: "Door Staff", description: "our own wording" } });
    await db.employeeCategory.create({ data: { organizationId: t.org.id, code: "SEC-CCTV", name: "cctv  operator" } });
    const r = await applyIndustryTemplate(t.ctx("HR_ADMIN"), "SECURITY");
    expect(r.skipped.map((s) => s.code).sort()).toEqual(["CCTV-OP", "GUARD"]);
    const kept = await db.employeeCategory.findUniqueOrThrow({ where: { id: mine.id } });
    expect(kept).toMatchObject({ code: "GUARD", name: "Door Staff", description: "our own wording" });
    expect((await cats(t.org.id)).length).toBe(2 + 3);
  });

  it("does not touch employees, contracts or rates that use existing categories", async () => {
    const t = await fresh();
    const before = [await db.employee.count({ where: { organizationId: t.org.id } }), await db.contractRate.count({ where: { organizationId: t.org.id } }), await db.salaryStructure.count({ where: { organizationId: t.org.id } })];
    await applyIndustryTemplate(t.ctx("HR_ADMIN"), "ADMIN");
    expect([await db.employee.count({ where: { organizationId: t.org.id } }), await db.contractRate.count({ where: { organizationId: t.org.id } }), await db.salaryStructure.count({ where: { organizationId: t.org.id } })]).toEqual(before);
  });
});

describe("who may add one, and where", () => {
  it("only someone who may manage employees; nothing is added otherwise", async () => {
    const t = await fresh();
    for (const role of ["SUPERVISOR", "AUDITOR", "OPERATIONS", "EMPLOYEE"] as const) await expect(applyIndustryTemplate(t.ctx(role), "SECURITY")).rejects.toThrow();
    expect(await cats(t.org.id)).toHaveLength(0);
    expect(await audits(t.org.id)).toHaveLength(0);
  });
  it("an unknown list is refused in words and adds nothing", async () => {
    const t = await fresh();
    await expect(applyIndustryTemplate(t.ctx("HR_ADMIN"), "NOPE")).rejects.toThrow(/not a starter list/);
    expect(await cats(t.org.id)).toHaveLength(0);
  });
  it("a company that already has a category with a code is judged on its OWN categories only, and another company is never touched", async () => {
    const a = await fresh();
    const b = await fresh();
    await db.employeeCategory.create({ data: { organizationId: b.org.id, code: "GUARD", name: "Security Guard" } });
    const r = await applyIndustryTemplate(a.ctx("HR_ADMIN"), "SECURITY");
    expect(r.skipped).toEqual([]);
    expect((await cats(a.org.id)).length).toBe(templateByKey("SECURITY")!.categories.length);
    expect((await cats(b.org.id)).length).toBe(1);
    expect(await audits(b.org.id)).toHaveLength(0);
  });
});

describe("what the page shows before anything is added", () => {
  it("says, for each list, how many would be added and how many are already there, and writes nothing", async () => {
    const t = await fresh();
    await db.employeeCategory.create({ data: { organizationId: t.org.id, code: "DRIVER", name: "Driver" } });
    const before = await cats(t.org.id);
    const plans = await industryTemplatePlans(t.ctx("HR_ADMIN"));
    expect(plans.map((p) => p.key)).toEqual(INDUSTRY_TEMPLATES.map((x) => x.key));
    const drivers = plans.find((p) => p.key === "DRIVERS")!;
    expect(drivers.toAdd).toBe(templateByKey("DRIVERS")!.categories.length - 1);
    expect(drivers.skipped).toBe(1);
    expect(await cats(t.org.id)).toEqual(before);
    expect(await audits(t.org.id)).toHaveLength(0);
  });
  it("is for people who may see employees only", async () => {
    const t = await fresh();
    await expect(industryTemplatePlans(t.ctx("PLATFORM_ADMIN" as Ctx["role"]))).rejects.toThrow();
  });
});
