import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { personalPayRateOn } from "@/server/services/pay-rates";
import { isolatedOrg } from "../helpers";

/**
 * docs/plans/version-tables-ties.md, answers 1 and 2 (founder, 2026-12-18). The loan pay (`loans.ts`) and the final settlement (`settlements.ts`) used to pick a person's personal pay rate by start
 * date alone, so two rates starting the same day were decided by the database's order, while the pay run (rates.ts, #405) used the one entered last. They now share one read, `personalPayRateOn`,
 * with the same rule. The application refuses to enter such a pair, so the rows are written directly. Invented values; own companies.
 */
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const ON = day("2027-03-15");
const EARLIER = new Date("2026-12-01T09:00:00Z");
const LATER = new Date("2026-12-10T09:00:00Z");

async function person() {
  const t = await isolatedOrg();
  const e = await db.employee.create({ data: { organizationId: t.org.id, employeeNumber: "VT-0001", firstName: "Ngozi", lastName: "Tester", employmentDate: day("2025-01-01"), categoryId: t.guardId } });
  const rate = (monthlyGross: string, effectiveFrom: string, createdAt: Date, over: Record<string, unknown> = {}) =>
    db.employeePayRate.create({ data: { organizationId: t.org.id, employeeId: e.id, monthlyGross, reason: "Test", approvedBy: "Test", effectiveFrom: day(effectiveFrom), createdAt, ...over } });
  return { orgId: t.org.id, employeeId: e.id, rate };
}

describe("a person's personal pay rate on a day", () => {
  it("two rates starting the same day: the one entered last applies, whichever was written first", async () => {
    const a = await person();
    await a.rate("125000.00", "2027-01-01", LATER); // entered last, written first
    await a.rate("120000.00", "2027-01-01", EARLIER);
    expect(Number((await personalPayRateOn(a.orgId, a.employeeId, ON))?.monthlyGross)).toBe(125000);

    const b = await person();
    await b.rate("120000.00", "2027-01-01", EARLIER); // written first
    await b.rate("125000.00", "2027-01-01", LATER); // entered last, written second
    expect(Number((await personalPayRateOn(b.orgId, b.employeeId, ON))?.monthlyGross)).toBe(125000);
  }, 60_000);

  it("a later start still beats an earlier one, even when the earlier one was entered later", async () => {
    const a = await person();
    await a.rate("110000.00", "2027-02-01", EARLIER);
    await a.rate("130000.00", "2027-01-01", LATER);
    expect(Number((await personalPayRateOn(a.orgId, a.employeeId, ON))?.monthlyGross)).toBe(110000);
  }, 60_000);

  it("ignores a rate that has ended or has not started, and another person's or company's rate", async () => {
    const a = await person();
    await a.rate("90000.00", "2026-01-01", EARLIER, { effectiveTo: day("2026-12-31") }); // ended
    await a.rate("140000.00", "2027-06-01", EARLIER); // not started
    expect(await personalPayRateOn(a.orgId, a.employeeId, ON)).toBeNull();

    const b = await person();
    await b.rate("100000.00", "2027-01-01", EARLIER);
    expect(await personalPayRateOn(a.orgId, b.employeeId, ON)).toBeNull(); // another company's employee
  }, 60_000);

  it("the last day of a rate counts", async () => {
    const a = await person();
    await a.rate("95000.00", "2027-01-01", EARLIER, { effectiveTo: ON });
    expect(Number((await personalPayRateOn(a.orgId, a.employeeId, ON))?.monthlyGross)).toBe(95000);
  }, 60_000);
});
