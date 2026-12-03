/**
 * HR analytics, PIECE A3: turnover and retention on top of the Attrition report. Read-only; needs `analytics.view`.
 *
 * Three things, all from what the system already records and all counts (no name, no employee number, no individual figure):
 *  1. New-hire retention by start-month cohort (30, 60, 90, 180 and 365 days), direct employees only. The rules are in `lib/retention.ts`.
 *  2. A month-by-month table of direct leavers (approved exits by last working day; the leaver's type is the dashboard's own rule, `leaverTypeOf`).
 *  3. The people who MOVED, not left: approved permanent, client and location transfers by effective date. Temporary transfers, reliefs, replacements and shift changes are
 *     not counted. A movement only creates deployments (see `approveMovement`); it never touches the employee's status, exit date or exit records, and a test proves it.
 */
import type { Ctx } from "@/lib/auth/context";
import { d, iso } from "@/lib/dates";
import { leaverTypeOf, monthBounds, monthsEndingAt, parseMonth, typeOn, type DataQualityNote, type MetricContract } from "@/lib/hr-metrics";
import { cohortOf, retentionRates, type RetentionHire } from "@/lib/hire-retention";
import { assertCan, BusinessError, db } from "./_base";
import { todayUtc } from "./hr-policy";

/** How many start months the retention table shows, ending at the month chosen. */
export const COHORT_MONTHS = 12;
const SEPARATE = ["CONSULTANT", "INTERNSHIP"];
/** The movements that mean someone's permanent place of work changed. A temporary transfer, a relief, a replacement or a shift change is not counted. */
export const MOVED_TYPES = ["PERMANENT_TRANSFER", "CLIENT_TRANSFER", "LOCATION_TRANSFER"] as const;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export async function retentionReport(ctx: Ctx, monthInput?: string | null, today: string = iso(todayUtc())) {
  assertCan(ctx, "analytics.view");
  const currentMonth = cohortOf(today);
  const throughMonth = monthInput ? parseMonth(monthInput) : currentMonth;
  if (!throughMonth) throw new BusinessError("That month isn't valid. Use the form 2026-10.");
  if (throughMonth > currentMonth) throw new BusinessError("That month has not started yet, so nobody has started in it.");
  const months = monthsEndingAt(throughMonth, COHORT_MONTHS);
  const from = d(monthBounds(months[0]).from);
  const to = d(monthBounds(throughMonth).to);

  const [employeeRows, contractRows, exitRows, moves] = await Promise.all([
    db.employee.findMany({
      where: { organizationId: ctx.orgId, employmentDate: { gte: from, lte: to } },
      select: { id: true, employmentDate: true, exitDate: true, status: true },
    }),
    db.employmentContract.findMany({ where: { organizationId: ctx.orgId }, select: { employeeId: true, type: true, startDate: true, endDate: true } }),
    db.exitRecord.findMany({
      where: { organizationId: ctx.orgId, status: "APPROVED", lastWorkingDate: { gte: from, lte: to } },
      select: { employeeId: true, lastWorkingDate: true },
    }),
    db.staffMovement.findMany({
      where: { organizationId: ctx.orgId, status: "APPROVED", movementType: { in: [...MOVED_TYPES] as never }, effectiveDate: { gte: from, lte: to } },
      select: { effectiveDate: true },
    }),
  ]);

  const contractsOf = new Map<string, MetricContract[]>();
  for (const c of contractRows) {
    const row: MetricContract = { employeeId: c.employeeId, type: String(c.type), startDate: iso(c.startDate), endDate: c.endDate ? iso(c.endDate) : null };
    contractsOf.set(c.employeeId, [...(contractsOf.get(c.employeeId) ?? []), row]);
  }

  const hires: RetentionHire[] = employeeRows.map((e) => ({
    id: e.id,
    hireDate: iso(e.employmentDate),
    exitDate: e.exitDate ? iso(e.exitDate) : null,
    status: String(e.status),
    type: typeOn(contractsOf.get(e.id) ?? [], iso(e.employmentDate)),
  }));
  const retention = retentionRates(hires, months, today);

  // leavers by month: approved exits of direct employees
  const leavers = new Map(months.map((m) => [m, 0]));
  for (const x of exitRows) {
    const lwd = iso(x.lastWorkingDate);
    if (SEPARATE.includes(leaverTypeOf(contractsOf.get(x.employeeId) ?? [], lwd))) continue;
    leavers.set(lwd.slice(0, 7), (leavers.get(lwd.slice(0, 7)) ?? 0) + 1);
  }
  const moved = new Map(months.map((m) => [m, 0]));
  for (const m of moves) moved.set(iso(m.effectiveDate).slice(0, 7), (moved.get(iso(m.effectiveDate).slice(0, 7)) ?? 0) + 1);
  const monthRows = months.map((month) => ({ month, leavers: leavers.get(month) ?? 0, moved: moved.get(month) ?? 0 }));

  const unknownTypeHires = retention.cohorts.reduce((a, c) => a + c.unknownType, 0);
  const quality: DataQualityNote[] = [];
  if (retention.statusWithoutExitDate > 0)
    quality.push({
      level: "WARNING",
      code: "STATUS_WITHOUT_EXIT_DATE",
      message: `${plural(retention.statusWithoutExitDate, "hire is", "hires are")} marked as having left but ${retention.statusWithoutExitDate === 1 ? "has" : "have"} no exit date, so their outcome is unknown. They are counted as neither still employed nor left.`,
    });
  if (unknownTypeHires > 0)
    quality.push({
      level: "WARNING",
      code: "UNKNOWN_TYPE",
      message: `${plural(unknownTypeHires, "hire has", "hires have")} no contract on file for the start date, so the type is unknown. They are counted as direct employees.`,
    });
  if (retention.exitBeforeStart > 0)
    quality.push({
      level: "WARNING",
      code: "EXIT_BEFORE_START",
      message: `${plural(retention.exitBeforeStart, "hire has", "hires have")} an exit date before the start date. They are counted as having left.`,
    });
  if (retention.excludedSeparate > 0)
    quality.push({ level: "INFO", code: "SEPARATE_EXCLUDED", message: `${plural(retention.excludedSeparate, "consultant or intern", "consultants and interns")} who started in these months ${retention.excludedSeparate === 1 ? "is" : "are"} left out: retention is for direct employees.` });

  return {
    throughMonth,
    today,
    cohorts: retention.cohorts,
    overall: retention.overall,
    excludedSeparate: retention.excludedSeparate,
    statusWithoutExitDate: retention.statusWithoutExitDate,
    exitBeforeStart: retention.exitBeforeStart,
    months: monthRows,
    totals: { leavers: monthRows.reduce((a, r) => a + r.leavers, 0), moved: monthRows.reduce((a, r) => a + r.moved, 0) },
    quality,
  };
}
