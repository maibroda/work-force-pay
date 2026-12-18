/**
 * Reads the personal pay rates that are about to end for one payroll period (docs/plans/csv-import-pay-rate-expiry.md, section 4.4). READ-ONLY.
 * The rule itself is the pure payRatesEnding (src/lib/payroll/pay-rate-ending.ts); this only fetches the rows it needs, so the payroll run and the People check ask exactly the same question.
 */
import { dayAfter, lookaheadEnd, payRatesEnding } from "@/lib/payroll/pay-rate-ending";
import { db } from "./_base";

/** For each person (of the company) with a personal pay rate that ends in this period or the next and is not taken over, the last day it applies. */
export async function payRatesEndingFor(orgId: string, period: { year: number; month: number; startDate: Date }): Promise<Map<string, Date>> {
  const lookahead = lookaheadEnd(period.year, period.month);
  const rows = await db.employeePayRate.findMany({
    where: {
      organizationId: orgId,
      // a rate that starts after the day following the look-ahead cannot cover any ending being looked for
      effectiveFrom: { lte: dayAfter(lookahead) },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: period.startDate } }],
    },
    select: { employeeId: true, effectiveFrom: true, effectiveTo: true },
  });
  return payRatesEnding(rows, period.startDate, lookahead);
}
