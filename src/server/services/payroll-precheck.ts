/**
 * The People check (docs/plans/payroll-precheck.md): before a payroll period is calculated, which people's records would be flagged?
 *
 * READ-ONLY. It writes nothing and changes no figure. It picks people by the same rule the run does (periodPeopleWhere) and applies the
 * same shared checks the run's validation applies (src/lib/payroll/people-check.ts), so what it shows is what the run would flag for
 * these records. It is advice: it does not stop anyone calculating. Figure-dependent findings (no rate for the days worked, negative net,
 * variance) only appear once the run has calculated, and the page says so.
 */
import type { Ctx } from "@/lib/auth/context";
import { iso, periodName } from "@/lib/dates";
import { fullName } from "@/lib/utils";
import {
  bankIssue,
  bankRecentlyChangedIssue,
  duplicateIssue,
  noDeploymentIssue,
  pendingArrearsIssue,
  pendingDeductionsIssue,
  payRateEndingIssue,
  pendingOvertimeIssue,
  periodPeopleWhere,
  workAfterExitIssue,
  type PersonIssue,
} from "@/lib/payroll/people-check";
import { assertCan, BusinessError, db } from "./_base";
import { findDuplicates } from "./employees";
import { payRatesEndingFor } from "./pay-rate-ending";
import { recentBankChanges } from "./change-requests";
import { setupItemsFor } from "./payroll-setup";

const EXITED = ["TERMINATED", "RESIGNED", "EXITED"];

export interface PeopleCheckFinding extends PersonIssue {
  employeeId: string | null;
  employeeNumber: string | null;
  name: string | null;
  /** The page that fixes it. */
  fixHref: string | null;
}

export async function peopleCheck(ctx: Ctx, periodId: string) {
  assertCan(ctx, "payroll.view");
  const period = await db.payrollPeriod.findFirst({ where: { id: periodId, organizationId: ctx.orgId } });
  if (!period) throw new BusinessError("Payroll period not found.");

  const [people, payRates, workRows, pendingOt, pendingArr, pendingDed, setup, endings] = await Promise.all([
    db.employee.findMany({
      where: periodPeopleWhere(ctx.orgId, period),
      select: {
        id: true, employeeNumber: true, firstName: true, middleName: true, lastName: true, status: true, exitDate: true,
        bankName: true, accountNumber: true, accountName: true,
        deployments: { select: { status: true } },
      },
      orderBy: { employeeNumber: "asc" },
    }),
    db.employeePayRate.findMany({
      where: { organizationId: ctx.orgId, effectiveFrom: { lte: period.endDate }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: period.endDate } }] },
      select: { employeeId: true },
    }),
    db.workRegister.findMany({
      where: { organizationId: ctx.orgId, date: { gte: period.startDate, lte: period.endDate } },
      select: { employeeId: true, date: true },
    }),
    db.overtime.count({ where: { organizationId: ctx.orgId, periodId: period.id, status: "PENDING" } }),
    db.arrears.count({ where: { organizationId: ctx.orgId, status: "PENDING" } }),
    db.deduction.count({ where: { organizationId: ctx.orgId, periodId: period.id, status: "PENDING" } }),
    setupItemsFor(db, ctx.orgId, period.endDate, period.startDate),
    payRatesEndingFor(ctx.orgId, period), // the same question the run asks (docs/plans/csv-import-pay-rate-expiry.md, section 4.4)
  ]);

  const withRate = new Set(payRates.map((r) => r.employeeId));
  const ids = people.map((p) => p.id);
  const findings: PeopleCheckFinding[] = [];
  const about = (employeeId: string | null, i: PersonIssue | null, fixHref: string | null) => {
    if (!i) return;
    const p = employeeId ? people.find((x) => x.id === employeeId) : undefined;
    findings.push({ ...i, employeeId, employeeNumber: p?.employeeNumber ?? null, name: p ? fullName(p) : null, fixHref });
  };

  for (const p of people) {
    const tag = `${p.employeeNumber} ${fullName(p)}`;
    const who = `/employees/${p.id}`;
    const exited = EXITED.includes(p.status);
    about(p.id, noDeploymentIssue({ tag, status: p.status }, p.deployments.some((d) => d.status === "ACTIVE"), withRate.has(p.id)), who);
    // a person who has left is not paid next period, so an ending pay rate is no news to them
    const endsOn = endings.get(p.id);
    if (endsOn && !exited) about(p.id, payRateEndingIssue({ tag }, iso(endsOn)), who);
    if (exited && p.exitDate) {
      const after = workRows.filter((w) => w.employeeId === p.id && w.date > p.exitDate!).length;
      about(p.id, workAfterExitIssue({ tag }, iso(p.exitDate), after), "/operations/work-register");
    }
    // a person who has left and is not paid this month has no bank account to check (the run checks only those it pays)
    if (!exited || (p.exitDate && p.exitDate >= period.startDate)) about(p.id, bankIssue({ tag, bankName: p.bankName, accountNumber: p.accountNumber, accountName: p.accountName }), who);
  }

  const [changed, dups] = await Promise.all([recentBankChanges(ctx.orgId, ids), findDuplicates(ctx, ids)]);
  const seen = new Set<string>();
  for (const c of changed) {
    if (seen.has(c.employeeId)) continue;
    seen.add(c.employeeId);
    about(c.employeeId, bankRecentlyChangedIssue(c.appliedAt!, c.requestedBy, c.decidedBy), `/employees/${c.employeeId}`);
  }
  // findDuplicates lists each group lowest staff number first (one shared rule), which is also how the pay run reads it: the finding is on the same person with the same sentence
  for (const f of dups) {
    const people = f.employees;
    about(people[0].id, duplicateIssue(f.type, f.value, people.map((e) => e.employeeNumber)), `/employees/${people[0].id}`);
  }
  about(null, pendingOvertimeIssue(pendingOt), "/payroll/overtime");
  about(null, pendingArrearsIssue(pendingArr), "/payroll/arrears");
  about(null, pendingDeductionsIssue(pendingDed), "/payroll/deductions");

  const rank = { CRITICAL: 0, WARNING: 1, INFO: 2 } as const;
  findings.sort((a, b) => rank[a.severity] - rank[b.severity] || (a.employeeNumber ?? "~").localeCompare(b.employeeNumber ?? "~"));
  const flaggedPeople = new Set(findings.filter((f) => f.employeeId && f.severity !== "INFO").map((f) => f.employeeId));
  return {
    periodId: period.id,
    periodName: periodName(period.year, period.month),
    peopleChecked: people.length,
    peopleNeedingAttention: flaggedPeople.size,
    critical: findings.filter((f) => f.severity === "CRITICAL").length,
    findings,
    ruleBooks: setup,
    ready: findings.every((f) => f.severity === "INFO") && setup.every((s) => s.state === "OK"),
  };
}
