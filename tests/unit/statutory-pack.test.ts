import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PACK_KINDS, nigeria2026Pack, packDraftFor, reverifyOverdue, REVERIFY_BY } from "@/lib/payroll/packs/ng-2026";
import { employerCostRuleSchema, payrollRuleSchema, pensionRuleSchema, taxRuleSchema } from "@/server/services/statutory";

/** The Nigeria 2026 starter pack (docs/plans/nigeria-2026-draft-pack.md): data with sources, never logic, and nothing inherited from the old guarding defaults. */
describe("the Nigeria 2026 starter pack", () => {
  it("has one draft for each of the four rule books", () => {
    expect(nigeria2026Pack().map((d) => d.kind).sort()).toEqual([...PACK_KINDS].sort());
  });

  it("carries the same PAYE bands as the golden dataset, to the naira", () => {
    const csv = readFileSync(path.join(__dirname, "../golden/golden_tax_bands.csv"), "utf8").trim().split(/\r?\n/).slice(1);
    const golden = csv.map((l) => {
      const [, lo, hi, rate] = l.split(",");
      return { lowerBound: Number(lo), upperBound: hi === "" ? null : Number(hi), rate: Number(rate) * 100 };
    });
    const bands = (packDraftFor("TAX").input as { bands: Array<{ lowerBound: number; upperBound: number | null; rate: number }> }).bands;
    expect(bands.map((b) => ({ ...b, rate: Math.round(b.rate * 1000) / 1000 }))).toEqual(golden.map((g) => ({ ...g, rate: Math.round(g.rate * 1000) / 1000 })));
  });

  it("labels every figure with its source and a value, and every draft with an effective date", () => {
    for (const d of nigeria2026Pack()) {
      expect(d.effectiveFrom, d.kind).toBe("2026-01-01");
      expect(d.figures.length, d.kind).toBeGreaterThan(0);
      for (const f of d.figures) {
        expect(f.label.trim(), `${d.kind} label`).not.toBe("");
        expect(f.value.trim(), `${d.kind} ${f.label}`).not.toBe("");
        expect(["OFFICIAL", "PROFESSIONAL_SUMMARY", "SECONDARY", "PROPOSAL"], `${d.kind} ${f.label}`).toContain(f.source);
      }
    }
  });

  it("sets every employer-cost loading the pack does not support to an explicit 0 (nothing inherited from the old guarding defaults)", () => {
    const e = packDraftFor("EMPLOYER_COST").input as Record<string, number>;
    for (const k of ["nhfMedicalPct", "insurancePct", "uniformKitsPct", "recruitmentTrainingPct", "leaveRelieverPct", "outsourcingLeaveAllowancePct"]) expect(e[k], k).toBe(0);
    expect([e.itfPct, e.nsitfPct]).toEqual([1, 1]);
  });

  it("proposes the 30-day basis, 1.5 times overtime and the one-third cap, and leaves the commercial figures to be typed", () => {
    const p = packDraftFor("PAYROLL");
    expect(p.input).toMatchObject({ prorationBasis: "FIXED_30", overtimeMultiplier: 1.5, maxDeductionPctOfGross: 33.33 });
    expect(p.figures.filter((f) => ["Pay for part of a month", "Overtime", "Recoverable non-statutory deductions"].includes(f.label)).every((f) => f.source === "PROPOSAL")).toBe(true);
    expect(p.needsEntry.map((n) => n.field).sort()).toEqual(["backOfficeChargePct", "defaultOperativeSharePct", "maxOvertimeHoursPerMonth"]);
    for (const n of p.needsEntry) expect(p.input, n.field).not.toHaveProperty(n.field);
  });

  it("leaves the open questions open: no PAYE remittance date, and the pension floor and ITF eligibility are listed to confirm", () => {
    const tax = packDraftFor("TAX");
    expect(tax.input).not.toHaveProperty("payeDueDay");
    expect(tax.toConfirm.join(" ")).toMatch(/10th or the 21st/);
    expect(packDraftFor("PENSION").toConfirm.join(" ")).toMatch(/18% or 20%/);
    expect(packDraftFor("EMPLOYER_COST").toConfirm.join(" ")).toMatch(/ITF/);
    expect(packDraftFor("PAYROLL").toConfirm.join(" ")).toMatch(/one-third cap/);
  });

  it("is accepted by the creators it is activated through (so the pack and the creators cannot drift apart)", () => {
    expect(() => taxRuleSchema.parse({ ...packDraftFor("TAX").input, draft: true })).not.toThrow();
    expect(() => pensionRuleSchema.parse(packDraftFor("PENSION").input)).not.toThrow();
    expect(() => employerCostRuleSchema.parse(packDraftFor("EMPLOYER_COST").input)).not.toThrow();
    expect(() => payrollRuleSchema.parse({ ...packDraftFor("PAYROLL").input, defaultOperativeSharePct: 50, maxOvertimeHoursPerMonth: 40, backOfficeChargePct: 10 })).not.toThrow();
  });

  it("flags the figures for re-verification once the 4 March 2027 date has passed", () => {
    expect(REVERIFY_BY).toBe("2027-03-04");
    expect(reverifyOverdue("2027-03-04")).toBe(false);
    expect(reverifyOverdue("2027-03-05")).toBe(true);
  });
});
