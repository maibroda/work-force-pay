import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { enableBureau } from "@/server/services/bureau";
import { createLead, createPartner, updateLead } from "@/server/services/crm";
import { createEmployee } from "@/server/services/employees";
import { generateLetter } from "@/server/services/letters";
import { overrideIssue } from "@/server/services/payroll";
import { explainIssue } from "@/server/services/payroll-controls";
import { addGuarantor, releaseGuarantorsOnExit } from "@/server/services/personal-records";
import { isolatedOrg, uid } from "../helpers";

/**
 * docs/plans/audit-no-personal-values.md, Part B: the lines where a person's name sat under a field name that gives nothing away
 * (a message, a recipient, an owner). They carry ids and codes instead. Every name here is made up.
 */
const entry = (orgId: string, action: string) => db.auditLog.findFirstOrThrow({ where: { organizationId: orgId, action } });
const text = (r: { oldValue: unknown; newValue: unknown }) => JSON.stringify([r.oldValue, r.newValue]);
const worker = (ctx: Ctx, categoryId: string) => createEmployee(ctx, { firstName: "Qqfirst", lastName: "Qqlast", employmentDate: "2024-01-08", categoryId });
const person = async (orgId: string, role: Ctx["role"], name: string): Promise<Ctx> => {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${uid()}${uid()}@ids.test`.toLowerCase(), name, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
};

describe("payroll findings", () => {
  async function finding() {
    const t = await isolatedOrg();
    const emp = await worker(t.ctx("HR_ADMIN"), t.guardId);
    const period = await db.payrollPeriod.create({
      data: { organizationId: t.org.id, name: "March 2026", year: 2026, month: 3, startDate: new Date("2026-03-01T00:00:00Z"), endDate: new Date("2026-03-31T00:00:00Z") },
    });
    const run = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "CALCULATED" } });
    const issue = await db.payrollValidationIssue.create({
      data: {
        organizationId: t.org.id, runId: run.id, employeeId: emp.id, category: "SALARY", severity: "CRITICAL", code: "SAMPLE_CODE",
        message: `EMP-9 Qqfirst Qqlast: net pay moved to NGN 123,456.78 in March 2026.`, requiresExplanation: true,
      },
    });
    const ref = { code: "SAMPLE_CODE", category: "SALARY", severity: "CRITICAL", runId: run.id, employeeId: emp.id };
    return { t, issue, ref };
  }

  it("an explanation records which finding, by code and ids, not its message", async () => {
    const { t, issue, ref } = await finding();
    await explainIssue(t.ctx("PAYROLL_ADMIN"), issue.id, "Backdated allowance paid this month");
    const r = await entry(t.org.id, "PAYROLL_VARIANCE_EXPLAIN");
    expect(r.entityId).toBe(issue.id);
    expect(r.oldValue).toEqual(ref);
    expect(r.reason).toBe("Backdated allowance paid this month");
    expect(text(r)).not.toMatch(/Qqfirst|Qqlast|123,456/);
  });

  it("an override records the same, and keeps the reason", async () => {
    const { t, issue, ref } = await finding();
    await overrideIssue(t.ctx("FINANCE"), issue.id, "Checked against the signed instruction");
    const r = await entry(t.org.id, "VALIDATION_OVERRIDE");
    expect(r.oldValue).toEqual(ref);
    expect(r.reason).toBe("Checked against the signed instruction");
    expect(text(r)).not.toMatch(/Qqfirst|Qqlast|123,456/);
  });
});

describe("letters and guarantors", () => {
  it("a generated letter records its reference and type against the employee, not who it is addressed to", async () => {
    const t = await isolatedOrg();
    const hr = t.ctx("HR_ADMIN");
    const emp = await worker(hr, t.guardId);
    await generateLetter(hr, { type: "EMPLOYMENT_CONFIRMATION", employeeId: emp.id });
    const r = await entry(t.org.id, "LETTER_GENERATE");
    expect(r.entityId).toBe(emp.id);
    expect(r.newValue).toEqual({ reference: expect.any(String), type: "EMPLOYMENT_CONFIRMATION" });
    expect(text(r)).not.toMatch(/Qqfirst|Qqlast/);
  });

  it("guarantors released on exit are listed by their ids", async () => {
    const t = await isolatedOrg();
    const hr = t.ctx("HR_ADMIN");
    const emp = await worker(hr, t.guardId);
    const one = await addGuarantor(hr, emp.id, { fullName: "Qqguarantor One", relationship: "Friend", phone: "08000000001", address: "1 Sample Road" });
    const two = await addGuarantor(hr, emp.id, { fullName: "Qqguarantor Two", relationship: "Uncle", phone: "08000000002", address: "2 Sample Road" });
    await db.employee.update({ where: { id: emp.id }, data: { status: "RESIGNED" } });
    await releaseGuarantorsOnExit(hr, emp.id, "Cleared, nothing owed");
    const r = await entry(t.org.id, "GUARANTOR_RELEASE_ON_EXIT");
    expect((r.newValue as { released: string[] }).released.sort()).toEqual([one.id, two.id].sort());
    expect(text(r)).not.toContain("Qqguarantor");
  });
});

describe("the sales pipeline", () => {
  it("a partner is recorded by id, and a change of owner by user id", async () => {
    const t = await isolatedOrg();
    const founder = await person(t.org.id, "COMPANY_ADMIN", "Qqfounder Person");
    const first = await person(t.org.id, "BUSINESS_DEV", "Qqowner First");
    const second = await person(t.org.id, "BUSINESS_DEV", "Qqowner Second");
    await enableBureau(founder);

    const partner = await createPartner(first, { name: "Qqpartner Person", kind: "OTHER", commissionPct: 10, commissionMonths: 12 });
    const made = await entry(t.org.id, "CRM_PARTNER_CREATE");
    expect(made.entityId).toBe(partner.id);
    expect(made.newValue).toEqual({ commissionPct: 10, commissionMonths: 12 });

    const company = `Sample Co ${uid()}`;
    const lead = await createLead(first, { company, contactName: "Qqcontact Person" });
    await updateLead(first, lead.id, { company, contactName: "Qqcontact Person", ownerUserId: second.userId });
    const changed = await entry(t.org.id, "CRM_LEAD_UPDATE");
    expect(changed.oldValue).toMatchObject({ company, ownerUserId: first.userId });
    expect(changed.newValue).toMatchObject({ company, ownerUserId: second.userId });
    expect(text(changed)).not.toContain("Qqowner");
  });
});
