import { compareNewestStart } from "@/lib/dates";
import { num } from "@/lib/money";
import type { CalcType, ComponentOverride } from "./structure";

/** An approved salary override as the pay run reads it (a stored row has all of these). */
export interface OverrideRow {
  id?: string;
  employeeId: string;
  componentCode: string;
  calcType: CalcType;
  percentage: unknown;
  fixedAmount: unknown;
  reason: string;
  effectiveFrom: Date;
  createdAt?: Date;
}

/**
 * The salary overrides that apply to one person: one per component, the one that started latest; on the same start date the one ENTERED last, then the higher id (the founder's answer 1,
 * docs/plans/unordered-reads-fixes.md), so the answer never depends on the order the database returned the rows in. Pure: it was inside payroll.ts and moved here so it can be tested.
 */
export function overridesForEmployee(rows: readonly OverrideRow[], employeeId: string): ComponentOverride[] {
  return rows
    .filter((o) => o.employeeId === employeeId)
    .sort(compareNewestStart)
    .filter((o, i, arr) => arr.findIndex((z) => z.componentCode === o.componentCode) === i)
    .map((o) => ({
      componentCode: o.componentCode,
      calcType: o.calcType,
      percentage: o.percentage === null ? null : num(o.percentage),
      fixedAmount: o.fixedAmount === null ? null : num(o.fixedAmount),
      reason: o.reason,
    }));
}
