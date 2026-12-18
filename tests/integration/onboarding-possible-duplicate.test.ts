import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { buildTemplate } from "@/lib/bulk-onboarding/template";
import { listOnboardingIssues, setOnboardingEnabled, uploadOnboardingFile } from "@/server/services/onboarding-batch";
import { createEmployee } from "@/server/services/employees";
import { isolatedOrg } from "../helpers";

/**
 * Bulk onboarding 3b-3: a person the company already has with the same name and date of birth as a guard in the workbook is a WARNING that names the staff number only
 * (docs/plans/bulk-onboarding-3b-staff.md, section 2). Nothing is posted. Invented data only: the sample's first guard (EMP-0001, born 1985-01-10).
 */
describe("bulk onboarding: a possible duplicate of a person the company already has", () => {
  it("warns on the sample's first guard, names the staff number and never the name or the date of birth, and posts nothing", async () => {
    const t = await isolatedOrg();
    const admin = t.ctx("COMPANY_ADMIN");
    const payroll = t.ctx("PAYROLL_ADMIN");
    await setOnboardingEnabled(admin, true);
    const grades: Record<string, string> = {};
    for (const g of ["Guard", "Supervisor", "Team Lead"]) grades[g] = (await db.employeeCategory.create({ data: { organizationId: t.org.id, code: `PD-${g.toUpperCase().replace(/\W/g, "").slice(0, 10)}`, name: g } })).id;
    // someone with the same name and date of birth as the sample's first guard, under a different staff number
    const existing = await createEmployee(admin, { firstName: "Tunde", lastName: "Adeyemi", dateOfBirth: "1985-01-10", employmentDate: "2026-01-05", categoryId: grades.Guard });
    expect(existing.employeeNumber).not.toBe("EMP-0001");
    const employeesBefore = await db.employee.count({ where: { organizationId: t.org.id } });

    const b = await uploadOnboardingFile(payroll, { fileName: "sample.xlsx", bytes: await buildTemplate({ sample: true }) });
    const warnings = (await listOnboardingIssues(payroll, b.id, { severity: "WARNING" })).issues.filter((i) => i.code === "POSSIBLE_DUPLICATE_PERSON");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ sheet: "GUARDS", row: 2 });
    expect(warnings[0].message).toContain(existing.employeeNumber);

    // no name and no date of birth anywhere the check leaves a trace
    const rows = await db.onboardingIssue.findMany({ where: { batchId: b.id } });
    const batch = await db.onboardingBatch.findUniqueOrThrow({ where: { id: b.id } });
    const text = JSON.stringify([rows, batch]);
    for (const secret of ["Tunde", "Adeyemi", "1985-01-10"]) expect(text, secret).not.toContain(secret);
    expect(await db.employee.count({ where: { organizationId: t.org.id } })).toBe(employeesBefore); // nothing posted
  }, 180_000);

  it("is not raised against another company's person (tenant isolation)", async () => {
    const mine = await isolatedOrg();
    const theirs = await isolatedOrg();
    await setOnboardingEnabled(mine.ctx("COMPANY_ADMIN"), true);
    for (const g of ["Guard", "Supervisor", "Team Lead"]) await db.employeeCategory.create({ data: { organizationId: mine.org.id, code: `PI-${g.toUpperCase().replace(/\W/g, "").slice(0, 10)}`, name: g } });
    const cat = await db.employeeCategory.create({ data: { organizationId: theirs.org.id, code: "PI-OTHER", name: "Guard" } });
    await createEmployee(theirs.ctx("COMPANY_ADMIN"), { firstName: "Tunde", lastName: "Adeyemi", dateOfBirth: "1985-01-10", employmentDate: "2026-01-05", categoryId: cat.id });
    const b = await uploadOnboardingFile(mine.ctx("PAYROLL_ADMIN"), { fileName: "sample.xlsx", bytes: await buildTemplate({ sample: true }) });
    const all = (await listOnboardingIssues(mine.ctx("PAYROLL_ADMIN"), b.id)).issues;
    expect(all.filter((i) => i.code === "POSSIBLE_DUPLICATE_PERSON")).toHaveLength(0);
  }, 180_000);
});
