import type { Ctx } from "@/lib/auth/context";
import { INDUSTRY_TEMPLATES, planApplication, templateByKey, type TemplateCategory } from "@/lib/industry-templates";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";

/**
 * Industry starter lists (docs/plans/industry-templates.md). A list is job-category LABELS only. Adding one creates, in the caller's own company, each category whose code and name are not
 * there yet, in one transaction, with one audit entry. It never edits or removes a category, never touches an employee, rate, contract or structure, and adding it twice adds nothing.
 */
export async function industryTemplatePlans(ctx: Ctx) {
  assertCan(ctx, "employee.view");
  const existing = await db.employeeCategory.findMany({ where: { organizationId: ctx.orgId }, select: { code: true, name: true } });
  return INDUSTRY_TEMPLATES.map((t) => {
    const p = planApplication(existing, t);
    return { key: t.key, name: t.name, about: t.about, categories: t.categories, toAdd: p.toAdd.length, skipped: p.skipped.length };
  });
}

export async function applyIndustryTemplate(ctx: Ctx, key: string): Promise<{ added: TemplateCategory[]; skipped: Array<TemplateCategory & { because: string }> }> {
  assertCan(ctx, "employee.manage");
  const template = templateByKey(String(key));
  if (!template) throw new BusinessError("That is not a starter list.");
  return db.$transaction(async (tx) => {
    const existing = await tx.employeeCategory.findMany({ where: { organizationId: ctx.orgId }, select: { code: true, name: true } });
    const plan = planApplication(existing, template);
    for (const c of plan.toAdd) await tx.employeeCategory.create({ data: { organizationId: ctx.orgId, code: c.code, name: c.name, description: c.description } });
    await logAudit(ctx, { action: "CATEGORY_TEMPLATE_APPLY", entity: "EmployeeCategory", entityId: template.key, newValue: { template: template.key, added: plan.toAdd.map((c) => c.code), skipped: plan.skipped.map((c) => ({ code: c.code, because: c.because })) } }, tx);
    return { added: plan.toAdd, skipped: plan.skipped };
  });
}
