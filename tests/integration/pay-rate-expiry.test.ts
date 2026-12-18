import { describe, expect, it } from "vitest";
import type { Ctx } from "@/lib/auth/context";
import type { Role } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import { createEmployee } from "@/server/services/employees";
import { approvePayRate, proposePayRate, recordProposal } from "@/server/services/pay-rate-proposals";
import { isolatedOrg } from "../helpers";

/**
 * Bulk onboarding 3b, slice 1a, the founder's decision 8 of 2026-12-13: a personal-gross adjustment that comes from the onboarding workbook (source ONBOARDING_OVERRIDE) MUST have an
 * explicit expiry date. The pay run already honours an end date on a pay rate (tests/unit/rates-pay-rate-precedence.test.ts: "one that has ended no longer applies"), so once the end date
 * reaches the pay rate the adjustment stops by itself and the person falls back to the contract rate; it never rolls over. Adjustments made by hand, and the existing employee CSV import
 * (a permanent personal gross for back-office staff is normal there), keep working with no expiry. Everything here is invented.
 */
const person = (orgId: string, role: Role, n = 1): Ctx => ({ userId: `${orgId}-${role}-${n}`, orgId, role, name: `${role} ${n}`, email: `${role.toLowerCase()}${n}@${orgId}.test`, employeeId: null });
const emp = (categoryId: string, n: string) => ({ firstName: "A", lastName: n, employmentDate: "2026-01-01", categoryId });
const ask = (employeeId: string, over: Record<string, unknown> = {}) => ({ employeeId, monthlyGross: "95000", reason: "Agreed at hire, below the contract rate", effectiveFrom: "2026-11-01", ...over });
const viaWorkbook = (ctx: Ctx, input: ReturnType<typeof ask>) => db.$transaction((tx) => recordProposal(ctx, tx, input as never, "ONBOARDING_OVERRIDE" as never));

describe("an adjustment from the onboarding workbook needs an expiry", () => {
  it("is refused without an expiry date, with a message that says so", async () => {
    const t = await isolatedOrg();
    const hr = person(t.org.id, "HR_ADMIN");
    const e = await createEmployee(hr, emp(t.officeId, "One"));
    await expect(viaWorkbook(hr, ask(e.id))).rejects.toThrow(/expiry/i);
    await expect(viaWorkbook(hr, ask(e.id, { effectiveTo: "" }))).rejects.toThrow(/expiry/i);
    expect(await db.payRateProposal.count({ where: { employeeId: e.id } })).toBe(0);
  });

  it("is refused when the expiry is not a real date, or is not after the start", async () => {
    const t = await isolatedOrg();
    const hr = person(t.org.id, "HR_ADMIN");
    const e = await createEmployee(hr, emp(t.officeId, "Two"));
    await expect(viaWorkbook(hr, ask(e.id, { effectiveTo: "31/12/2026" }))).rejects.toThrow(/expiry/i);
    await expect(viaWorkbook(hr, ask(e.id, { effectiveTo: "2026-11-01" }))).rejects.toThrow(/after/i);
    await expect(viaWorkbook(hr, ask(e.id, { effectiveTo: "2026-10-01" }))).rejects.toThrow(/after/i);
    expect(await db.payRateProposal.count({ where: { employeeId: e.id } })).toBe(0);
  });

  it("is kept with the proposal, and the audit entry names the field without the amount", async () => {
    const t = await isolatedOrg();
    const hr = person(t.org.id, "HR_ADMIN");
    const e = await createEmployee(hr, emp(t.officeId, "Three"));
    const p = await viaWorkbook(hr, ask(e.id, { effectiveTo: "2027-04-30" }));
    expect(p).toMatchObject({ status: "PENDING", source: "ONBOARDING_OVERRIDE" });
    expect(p.effectiveTo?.toISOString().slice(0, 10)).toBe("2027-04-30");
    const entry = await db.auditLog.findFirstOrThrow({ where: { organizationId: t.org.id, action: "PAY_RATE_PROPOSED", entityId: p.id } });
    const text = JSON.stringify(entry.newValue);
    expect(text).toContain("effectiveTo");
    expect(text).not.toContain("95000");
  });

  it("becomes the end date of the pay rate when a second person approves, so the pay run stops applying it after that day", async () => {
    const t = await isolatedOrg();
    const hr = person(t.org.id, "HR_ADMIN");
    const e = await createEmployee(hr, emp(t.officeId, "Four"));
    const p = await viaWorkbook(hr, ask(e.id, { effectiveTo: "2027-04-30" }));
    await approvePayRate(person(t.org.id, "PAYROLL_ADMIN"), p.id);
    const rate = await db.employeePayRate.findFirstOrThrow({ where: { employeeId: e.id } });
    expect(rate.effectiveFrom.toISOString().slice(0, 10)).toBe("2026-11-01");
    expect(rate.effectiveTo?.toISOString().slice(0, 10)).toBe("2027-04-30");
    expect(rate.monthlyGross.toString()).toBe("95000");
  });

  it("cannot be approved once its last day has passed: nothing is made, and it stays pending so it can be rejected", async () => {
    const t = await isolatedOrg();
    const hr = person(t.org.id, "HR_ADMIN");
    const e = await createEmployee(hr, emp(t.officeId, "Nine"));
    const p = await viaWorkbook(hr, ask(e.id, { effectiveFrom: "2026-01-01", effectiveTo: "2026-02-01" }));
    await expect(approvePayRate(person(t.org.id, "PAYROLL_ADMIN"), p.id)).rejects.toThrow(/already expired/i);
    expect(await db.employeePayRate.count({ where: { employeeId: e.id } })).toBe(0);
    expect((await db.payRateProposal.findUniqueOrThrow({ where: { id: p.id } })).status).toBe("PENDING");
  });

  it("is still decided by someone other than the person who made it (the existing rule, unchanged)", async () => {
    const t = await isolatedOrg();
    const maker = person(t.org.id, "PAYROLL_ADMIN");
    const e = await createEmployee(person(t.org.id, "HR_ADMIN"), emp(t.officeId, "Five"));
    const p = await viaWorkbook(maker, ask(e.id, { effectiveTo: "2027-04-30" }));
    await expect(approvePayRate(maker, p.id)).rejects.toThrow(/someone else/i);
  });
});

describe("everything else is as it was", () => {
  it("a proposal made by hand needs no expiry and ends nowhere; the pay rate it makes has no end date", async () => {
    const t = await isolatedOrg();
    const hr = person(t.org.id, "HR_ADMIN");
    const e = await createEmployee(hr, emp(t.officeId, "Six"));
    const p = await proposePayRate(hr, ask(e.id) as never);
    expect(p.effectiveTo).toBeNull();
    await approvePayRate(person(t.org.id, "PAYROLL_ADMIN"), p.id);
    expect((await db.employeePayRate.findFirstOrThrow({ where: { employeeId: e.id } })).effectiveTo).toBeNull();
  });

  // CHANGED 2026-12-18 on purpose, on the founder's decision (docs/plans/csv-import-pay-rate-expiry.md, accepted "both" and all four answers): this test used to pin that the employee CSV import
  // (source IMPORT) records a permanent proposal with no expiry. That reading was reversed: an import proposal now needs an expiry (the same rule as the workbook), and one that has an expiry
  // is recorded as before. The new rule is tested end to end in tests/integration/pay-rate-expiry-import.test.ts.
  it("the employee CSV import (source IMPORT) now needs an expiry, and records the proposal as before when it has one", async () => {
    const t = await isolatedOrg();
    const hr = person(t.org.id, "HR_ADMIN");
    const e = await createEmployee(hr, emp(t.officeId, "Seven"));
    await expect(db.$transaction((tx) => recordProposal(hr, tx, ask(e.id, { monthlyGross: "250000" }) as never, "IMPORT"))).rejects.toThrow(/needs an expiry date/i);
    const p = await db.$transaction((tx) => recordProposal(hr, tx, ask(e.id, { monthlyGross: "250000", effectiveTo: "2027-04-30" }) as never, "IMPORT"));
    expect(p).toMatchObject({ status: "PENDING", source: "IMPORT" });
    expect(p.effectiveTo?.toISOString().slice(0, 10)).toBe("2027-04-30");
  });

  it("a manual proposal that does carry an expiry has it checked the same way", async () => {
    const t = await isolatedOrg();
    const hr = person(t.org.id, "HR_ADMIN");
    const e = await createEmployee(hr, emp(t.officeId, "Eight"));
    await expect(proposePayRate(hr, ask(e.id, { effectiveTo: "2026-10-01" }) as never)).rejects.toThrow(/after/i);
    await expect(proposePayRate(hr, ask(e.id, { effectiveTo: "2027-04-30" }) as never)).resolves.toMatchObject({ status: "PENDING" });
  });
});
