import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { minimumWageRuleInForce } from "@/server/services/minimum-wage-rules";
import { employerCostRuleFor, payrollRuleFor, pensionRuleFor, taxRuleFor } from "@/server/services/statutory";
import { inForceRules } from "@/server/services/statutory-verification";
import { isolatedOrg } from "../helpers";

/**
 * docs/plans/version-tables-ties.md, answers 1 and 3 (founder, 2026-12-18). If two versions of a statutory rule are in force on the same day, the one ENTERED last applies, and the pay run and the
 * verification gate must pick the SAME one (they each run their own lookup). The application refuses to enter such a pair, so the rows are written directly, as a seed script or two people entering at
 * the same moment could. Each scenario writes the rows in a different order, so the database's own order cannot decide it. Own companies, invented values.
 */
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const ON = day("2027-03-15");
const EARLIER = new Date("2026-12-01T09:00:00Z"); // entered first
const LATER = new Date("2026-12-10T09:00:00Z"); // entered last: this one must apply

type Entered = { label: "EARLIER" | "LATER"; createdAt: Date };
const ORDERS: Record<string, Entered[]> = {
  "the rule entered last is written first": [{ label: "LATER", createdAt: LATER }, { label: "EARLIER", createdAt: EARLIER }],
  "the rule entered last is written second": [{ label: "EARLIER", createdAt: EARLIER }, { label: "LATER", createdAt: LATER }],
};

/** Two versions of every statutory rule, all starting 1 January 2027 and still open, written in the given order. */
async function world(order: Entered[]) {
  const t = await isolatedOrg();
  const org = t.org.id;
  for (const e of order) {
    const base = { organizationId: org, version: e.label, effectiveFrom: day("2027-01-01"), createdAt: e.createdAt };
    await db.taxRule.create({ data: { ...base, code: "NG-PAYE", name: "PAYE", bands: { create: [{ sortOrder: 1, lowerBound: 0, upperBound: null, rate: e.label === "LATER" ? 7 : 5 }] } } });
    await db.pensionRule.create({ data: { ...base, employeeRate: e.label === "LATER" ? 9 : 8, employerRate: 10, pensionableCodes: ["BASIC"] } });
    await db.payrollRule.create({ data: { ...base } });
    await db.employerCostRule.create({ data: { ...base } });
    await db.minimumWageRule.create({ data: { ...base, monthlyAmount: e.label === "LATER" ? "75000.00" : "70000.00", createdBy: "Test" } });
  }
  return org;
}

describe.each(Object.entries(ORDERS))("two statutory versions in force on the same day, %s", (_name, order) => {
  it("the pay run reads the version entered last for every rule", async () => {
    const org = await world(order);
    expect((await taxRuleFor(db, org, ON)).rule.version).toBe("LATER");
    expect((await pensionRuleFor(db, org, ON)).version).toBe("LATER");
    expect((await payrollRuleFor(db, org, ON)).rule.version).toBe("LATER");
    expect((await employerCostRuleFor(db, org, ON)).version).toBe("LATER");
    expect((await minimumWageRuleInForce(db, org, ON))?.version).toBe("LATER");
  }, 60_000);

  it("the verification gate reads the SAME version as the pay run, for every rule it checks", async () => {
    const org = await world(order);
    const gate = await inForceRules(db, org, ON, ["TAX", "PENSION", "EMPLOYER_COST", "MINIMUM_WAGE"]);
    expect(gate.TAX?.version).toBe((await taxRuleFor(db, org, ON)).rule.version);
    expect(gate.PENSION?.version).toBe((await pensionRuleFor(db, org, ON)).version);
    expect(gate.EMPLOYER_COST?.version).toBe((await employerCostRuleFor(db, org, ON)).version);
    expect(gate.MINIMUM_WAGE?.version).toBe((await minimumWageRuleInForce(db, org, ON))?.version);
    expect(gate.TAX?.version).toBe("LATER");
  }, 60_000);
});

describe("a later start still beats an earlier one, and another company's rules are never read", () => {
  it("a version that starts later applies even if it was entered earlier", async () => {
    const t = await isolatedOrg();
    const org = t.org.id;
    // starts 1 February but was entered first; starts 1 January and was entered last
    await db.pensionRule.create({ data: { organizationId: org, version: "STARTS-LATER", employeeRate: 8, employerRate: 10, pensionableCodes: ["BASIC"], effectiveFrom: day("2027-02-01"), createdAt: EARLIER } });
    await db.pensionRule.create({ data: { organizationId: org, version: "ENTERED-LAST", employeeRate: 9, employerRate: 10, pensionableCodes: ["BASIC"], effectiveFrom: day("2027-01-01"), createdAt: LATER } });
    expect((await pensionRuleFor(db, org, ON)).version).toBe("STARTS-LATER");
  }, 60_000);

  it("never reads another company's version", async () => {
    const mine = await isolatedOrg();
    const other = await isolatedOrg();
    await db.pensionRule.create({ data: { organizationId: other.org.id, version: "THEIRS", employeeRate: 9, employerRate: 10, pensionableCodes: ["BASIC"], effectiveFrom: day("2027-01-01"), createdAt: LATER } });
    await expect(pensionRuleFor(db, mine.org.id, ON)).rejects.toThrow(/No pension rule/);
  }, 60_000);
});
