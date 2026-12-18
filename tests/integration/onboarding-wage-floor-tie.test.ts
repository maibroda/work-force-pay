import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import { wageFloorCheck, type WageFloorGuard } from "@/lib/bulk-onboarding/wage-floor";
import { loadWageFloorReference } from "@/server/services/onboarding-wage-floor";
import { createStructure } from "@/server/services/structures";
import { isolatedOrg, uid } from "../helpers";

/**
 * docs/plans/unordered-reads-fixes.md (answer 1), the real loader: two contract rates for one client and grade that start the same day. The loader must hand the wage-floor check WHEN each was
 * entered, so the check judges the rate the pay run pays (the one entered last), not the lower one. Own company; invented figures: floor 70,000.00, share 70%, so 100,000.00 pays exactly
 * 70,000.00 (not below) and 95,000.00 pays 66,500.00 (below).
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const guard = (grade: string): WageFloorGuard => ({ clientCode: "TIE", siteCode: "TIE-HQ", siteState: "Ogun", grade, status: "Active", deploymentDate: "2026-02-01", exitDate: "", today: "2026-12-17", existingPerson: false, grossOverride: null });

describe("the wage-floor loader and a same-day tie", () => {
  it("the check judges the rate entered last, whether it is the higher or the lower amount", async () => {
    const t = await isolatedOrg();
    const org = t.org.id;
    const tag = uid();
    const structure = await createStructure(t.ctx("PAYROLL_ADMIN"), {
      code: `TI-${tag}`, name: `Tie structure ${tag}`, effectiveFrom: "2020-01-01", activate: true,
      components: DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: [10, 14, 15, 5, 15, 20, 2.5, 5, 13.5][i], taxable: true, pensionable: c.pensionable })),
    });
    const client = await db.client.create({ data: { organizationId: org, code: "TIE", name: "Tie Client" } });
    const contract = await db.contract.create({ data: { organizationId: org, clientId: client.id, contractNumber: "TIE-1", name: "Guarding", startDate: day("2026-01-01"), operativeSharePct: "70" } });
    await db.minimumWageRule.create({ data: { organizationId: org, version: "TIE-1", monthlyAmount: "70000", effectiveFrom: day("2024-07-19"), countedComponents: [], componentsConfirmed: true, categories: [], exemptionsNote: "", createdBy: "Test" } });
    await db.organization.update({ where: { id: org }, data: { minimumWageApplies: true } });

    // grade "Higher last": 95,000.00 entered first, 100,000.00 entered later -> pays 70,000.00 -> no warning
    // grade "Lower last": 100,000.00 entered first, 95,000.00 entered later -> pays 66,500.00 -> warning
    for (const [grade, first, second] of [["Higher last", "95000", "100000"], ["Lower last", "100000", "95000"]] as const) {
      const cat = await db.employeeCategory.create({ data: { organizationId: org, code: `T-${uid()}`.slice(0, 20), name: grade } });
      const make = (agreed: string, entered: string) => db.contractRate.create({ data: { organizationId: org, contractId: contract.id, categoryId: cat.id, salaryStructureId: structure.id, agreedRate: agreed, effectiveFrom: day("2026-01-01"), createdAt: new Date(entered) } });
      // written with the later-entered row FIRST, so the database's own order is the opposite of the entry order
      await make(second, "2026-11-05T08:00:00Z");
      await make(first, "2026-11-01T08:00:00Z");
    }
    const ref = await loadWageFloorReference(org);
    expect(ref.applies).toBe(true);
    expect(wageFloorCheck(guard("Higher last"), ref)).toEqual({ kind: "PASSED" });
    const lower = wageFloorCheck(guard("Lower last"), ref);
    expect(lower.kind).toBe("WARNING");
    if (lower.kind === "WARNING") expect(lower.message).toContain("NGN 66,500.00");
  }, 120_000);
});
