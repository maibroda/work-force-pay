import { findingRef } from "@/lib/audit-mask";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { Ctx } from "@/lib/auth/context";
import { daysInMonth, eachDay, iso, monthEnd, monthStart, periodName } from "@/lib/dates";
import { employeeProration, monthProration, type BasisRow } from "@/lib/paid-days";
import { addMonths, workingDatesBetween } from "@/lib/leave";
import { loadApprovedBases } from "./pay-basis";
import { holidayContext } from "./holidays";
import { getLeavePolicy } from "./leave";
import { num } from "@/lib/money";
import { asKobo, koboFromNaira, koboToNumber, koboToString, roundPlaces, subKobo, sumKobo } from "@/lib/money-exact";
import { planRecovery } from "@/lib/payroll/holiday-recovery";
import { missingStateSeverity, normaliseState } from "@/lib/nigeria-states";
import { buildHourlyEarnings, valueOfMinutes } from "@/lib/payroll/hourly-earnings";
import { addLeavePay, leaveWithoutBasic } from "@/lib/payroll/hourly-leave-pay";
import { mergeAllowanceSites } from "@/lib/payroll/sick-pay";
import { minimumPayFinding } from "@/lib/payroll/hourly-minimum";
import { hourlyLeaveDates, hourlyLeaveFinding } from "@/lib/payroll/hourly-leave";
import { percentOfAmount, totalOf } from "@/lib/payroll/pay-inputs";
import { fullName } from "@/lib/utils";
import {
  calculateEmployeePayroll,
  type AttendanceStatus,
  type EngineResult,
  type HourlySiteInput,
  type PayrollLine,
  type WorkDay,
} from "@/lib/payroll/engine";
import type { ComponentOverride } from "@/lib/payroll/structure";
import { overridesForEmployee } from "@/lib/payroll/overrides";
import { postRunToGl } from "./accounting";
import { assertCan, BusinessError, db, toJson } from "./_base";
import { contractLinesFrom, type AllocationForLines } from "./reports";
import { logAudit } from "./audit";
import { recordRunStatus } from "./run-status";
import { activeRecurringDeductionRules } from "./deduction-rules";
import { findDuplicates } from "./employees";
import { bankIssue, bankRecentlyChangedIssue, duplicateIssue, noDeploymentIssue, payRateEndingIssue, pendingArrearsIssue, pendingDeductionsIssue, pendingOvertimeIssue, periodPeopleWhere, workAfterExitIssue, type PersonIssue } from "@/lib/payroll/people-check";
import { payRatesEndingFor } from "./pay-rate-ending";
import { recentBankChanges } from "./change-requests";
import { CLIENT_MISMATCH, LOCATION_MISMATCH } from "./operations";
import { payrollReviewRequired, submissionBlockers, varianceIssues } from "./payroll-controls";
import { assertReviewNote, reviewRecordProblem, writeReviewRecord } from "./payroll-review-record";
import { mayReviewOwnPayroll, smallCompanyFor } from "./payroll-staff";
import { markExceptionUsed, selfApprovalAuthority } from "./sole-operator";
import { withdrawExceptionsForRun } from "./approval-exception-store";
import { loadSickPay, loadWithdrawnSickPay, sickDaysAlreadyPaid, allowanceDaysAlreadyPaid } from "./sick-pay";
import { holidayPaidAndWorkedFinding, holidayPaidByDate, loadHolidayPay } from "./holiday-pay";
import { escalatedAdjustments, loadAdjustmentPay, markAdjustmentsApplied } from "./holiday-adjustments";
import { holidayRecoveryEnabled, loadRecoveryBalances, recoveryFinding, recoveryNoPayFinding, saveRecoveryCuts, type SavedCut } from "./holiday-recovery";
import { hourlyDecreaseFinding, hourlyFindings, hourlyRateConflict, isHourlyOn, loadHourlyForPeriod, loadLateHourly, loadPayslipAllowances, loadPayslipHourly, monthlyRateWhileHourly, saveHourlyPieces } from "./hourly-payroll";
import { loadRateBook } from "./rates";
import { employerCostRuleFor, payrollRuleFor, pensionRuleFor, taxRuleFor } from "./statutory";
import { minimumWagePayCheckFor } from "./minimum-wage-pay-check";
import { enforceVerifiedRules } from "./statutory-verification";
import { assertPayrollSetupReady } from "./payroll-setup";
import { carryOverFollowUp } from "@/lib/compliance-findings";
import { enforcePolicyGate, payrollPolicyFindings, policyUseOfRun } from "./policy-gate";
import { enforceAttendanceApproved } from "./attendance-approval";
import { approvalFingerprint, assertMatchesApproval } from "./payment-integrity";
import { isRunFrom, runStatusesFrom } from "@/lib/run-status";
import { sendBackProblem } from "@/lib/payroll/issue";

const FROZEN_STATUSES = ["APPROVED", "LOCKED", "PAID", "CLOSED"] as const;
const EXITED = ["TERMINATED", "RESIGNED", "EXITED"];

// ───────────────────────────── Periods ─────────────────────────────

export async function createPeriod(ctx: Ctx, year: number, month: number) {
  assertCan(ctx, "payroll.run");
  if (month < 1 || month > 12) throw new BusinessError("Month must be between 1 and 12.");
  const exists = await db.payrollPeriod.findFirst({ where: { organizationId: ctx.orgId, year, month } });
  if (exists) throw new BusinessError(`Payroll period ${periodName(year, month)} already exists.`);
  const p = await db.payrollPeriod.create({
    data: {
      organizationId: ctx.orgId,
      name: periodName(year, month),
      year,
      month,
      startDate: monthStart(year, month),
      endDate: monthEnd(year, month),
      status: "OPEN",
    },
  });
  await logAudit(ctx, {
    action: "PAYROLL_PERIOD_CREATE",
    entity: "PayrollPeriod",
    entityId: p.id,
    newValue: p,
  });
  return p;
}

export async function listPeriods(ctx: Ctx) {
  return db.payrollPeriod.findMany({
    where: { organizationId: ctx.orgId },
    include: { runs: { orderBy: { runNumber: "asc" } } },
    orderBy: [{ year: "desc" }, { month: "desc" }],
  });
}

export async function getPeriod(ctx: Ctx, id: string) {
  return db.payrollPeriod.findFirst({
    where: { id, organizationId: ctx.orgId },
    include: { runs: { orderBy: { runNumber: "asc" } } },
  });
}

export async function currentRun(ctx: Ctx, periodId: string) {
  return db.payrollRun.findFirst({
    where: { organizationId: ctx.orgId, periodId, type: "REGULAR", status: { not: "SUPERSEDED" } },
    orderBy: { runNumber: "desc" },
  });
}

// ───────────────────────────── Engine input assembly ─────────────────────────────

interface Issue {
  employeeId: string | null;
  category: string;
  severity: "CRITICAL" | "WARNING" | "INFO";
  code: string;
  message: string;
  /** A written explanation is needed before the payroll can be submitted (variance findings). */
  requiresExplanation?: boolean;
  /** The policy a compliance finding is about, and what to do about it (legal governance, piece G4). */
  policyRef?: string;
  recommendedAction?: string;
}

/**
 * Builds engine inputs for every employee in the period from the WORK REGISTER (plus pay-rate
 * employees who are not deployed). Current location is never used.
 */
async function assemble(
  ctx: Ctx,
  period: { id: string; year: number; month: number; startDate: Date; endDate: Date },
  opts: { runId?: string; supplementary?: boolean },
) {
  // Phase A: say, in one message, every rule book the company still lacks for this payroll date, before the first lookup fails on its own.
  await assertPayrollSetupReady(db, ctx.orgId, period.endDate, periodName(period.year, period.month), period.startDate);
  const [tax, pension, rules, employerCosts] = await Promise.all([
    taxRuleFor(db, ctx.orgId, period.endDate),
    pensionRuleFor(db, ctx.orgId, period.endDate),
    payrollRuleFor(db, ctx.orgId, period.endDate),
    employerCostRuleFor(db, ctx.orgId, period.endDate),
  ]);
  const basisDays = rules.prorationBasis === "FIXED_30" ? 30 : daysInMonth(period.year, period.month);
  // the paid-days basis agreed per contract, the company's holidays, and unpaid leave (docs/plans/paid-days-basis.md): a contract with no approved setting keeps the company's rule above
  const [payBases, holidayCtx, leavePolicy, unpaidLeave, annualLeave] = await Promise.all([
    loadApprovedBases(db, ctx.orgId, period.startDate, period.endDate),
    holidayContext(db, ctx.orgId, period.year),
    getLeavePolicy(ctx.orgId),
    db.leaveRequest.findMany({ where: { organizationId: ctx.orgId, unpaid: true, status: "APPROVED", startDate: { lte: period.endDate }, endDate: { gte: period.startDate } }, select: { employeeId: true, startDate: true, endDate: true } }),
    // approved ANNUAL leave in the period: for a person paid by the hour it is not paid, and the payroll says so (H14 piece 0)
    db.leaveRequest.findMany({ where: { organizationId: ctx.orgId, unpaid: false, status: "APPROVED", startDate: { lte: period.endDate }, endDate: { gte: period.startDate } }, select: { employeeId: true, startDate: true, endDate: true } }),
  ]);
  const book = await loadRateBook(
    db,
    ctx.orgId,
    period.startDate,
    period.endDate,
    rules.defaultOperativeSharePct,
  );

  // hourly pay (docs/plans/hourly-payroll-phase4-plan.md): the approved hours, the approved hourly rates and how each person is paid; a supplementary run pays only the adjustments and the hours that missed the locked payroll (H22)
  const late = opts.supplementary ? await loadLateHourly(db, ctx.orgId, period) : null;
  const hourly = late ?? (await loadHourlyForPeriod(db, ctx.orgId, period.startDate, period.endDate));

  const [
    employees,
    work,
    overrides,
    overtime,
    arrears,
    others,
    deductions,
    movements,
    recurringDeductionRules,
  ] = await Promise.all([
    db.employee.findMany({
      where: periodPeopleWhere(ctx.orgId, period),
      include: { category: true, department: true, deployments: true },
    }),
    db.workRegister.findMany({
      where: { organizationId: ctx.orgId, date: { gte: period.startDate, lte: period.endDate } },
      include: { client: true, beat: true, contract: true, category: true },
      orderBy: { date: "asc" },
    }),
    db.employeeSalaryOverride.findMany({
      where: {
        organizationId: ctx.orgId,
        status: "APPROVED",
        effectiveFrom: { lte: period.endDate },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: period.startDate } }],
      },
    }),
    db.overtime.findMany({
      where: {
        organizationId: ctx.orgId,
        periodId: period.id,
        status: opts.supplementary ? "APPROVED" : { in: ["APPROVED", "PROCESSED"] },
      },
    }),
    db.arrears.findMany({
      where: {
        organizationId: ctx.orgId,
        status: { in: ["APPROVED", "PROCESSED"] },
        OR: [
          { processedRunId: null, status: "APPROVED" },
          ...(opts.runId ? [{ processedRunId: opts.runId }] : []),
        ],
      },
    }),
    db.otherEarning.findMany({
      where: {
        organizationId: ctx.orgId,
        periodId: period.id,
        status: opts.supplementary ? "APPROVED" : { in: ["APPROVED", "PROCESSED"] },
      },
    }),
    db.deduction.findMany({
      where: {
        organizationId: ctx.orgId,
        periodId: period.id,
        status: opts.supplementary ? "APPROVED" : { in: ["APPROVED", "PROCESSED"] },
      },
    }),
    db.staffMovement.findMany({
      where: {
        organizationId: ctx.orgId,
        status: "APPROVED",
        effectiveDate: { gte: period.startDate, lte: period.endDate },
      },
    }),
    activeRecurringDeductionRules(ctx.orgId, period.endDate),
  ]);
  return {
    tax,
    pension,
    rules,
    employerCosts,
    basisDays,
    payBases,
    holidays: holidayCtx.holidays,
    holidaysConfirmed: holidayCtx.confirmed,
    leaveWorkingDaysPerWeek: leavePolicy.workingDaysPerWeek,
    leaveEligibilityMonths: leavePolicy.eligibilityMonths,
    sickDaysPerYear: leavePolicy.sickDaysPerYear,
    unpaidLeave,
    annualLeave,
    book,
    hourly,
    late,
    employees,
    work,
    overrides,
    overtime,
    arrears,
    others,
    recurringDeductionRules,
    deductions,
    movements,
  };
}

type Assembled = Awaited<ReturnType<typeof assemble>>;

/**
 * The leave percentage for each of a person's hourly sites (H14): the contract rate's own percentage for their job role, in force on the LAST day worked at that site in the period, when it has one (0 = none on that contract);
 * otherwise the company's percentage from the payroll rules.
 */
function leavePctOfSite(book: Assembled["book"], categoryId: string, companyPct: number) {
  return (site: HourlySiteInput) => book.leavePctFor(site.contractId, categoryId, new Date(`${site.to}T00:00:00Z`)) ?? companyPct;
}

/** The finding for leave pay that could not be worked out because the site's salary structure has no Basic component (the leave percentage is taken of the Basic salary). */
function leaveNoBasicFinding(employeeId: string, label: string, periodName: string, site: HourlySiteInput): Issue {
  return {
    employeeId,
    category: "ATTENDANCE",
    severity: "CRITICAL",
    code: "HOURLY_LEAVE_NO_BASIC",
    message: `${label} has hours at ${site.beatName} in ${periodName} whose salary structure (${site.structure.name}) has no Basic component, so their leave pay (a percentage of the Basic salary) could not be worked out and is not paid. Add a Basic component to the structure.`,
  };
}

function workDaysFor(a: Assembled, employeeId: string): WorkDay[] {
  return a.work
    .filter((w) => w.employeeId === employeeId)
    .map((w) => ({
      date: w.date,
      clientId: w.clientId,
      clientName: w.client.name,
      contractId: w.contractId,
      beatId: w.beatId,
      beatName: w.beat.name,
      categoryId: w.categoryId,
      status: w.attendanceStatus as AttendanceStatus,
      overtimeHours: num(w.overtimeHours),
    }));
}

/** The ISO dates of an employee's APPROVED unpaid leave: its working days (by the company's leave working week) are not paid days. */
function unpaidDatesFor(a: Assembled, employeeId: string): Set<string> {
  const out = new Set<string>();
  for (const r of a.unpaidLeave) if (r.employeeId === employeeId) for (const dt of workingDatesBetween(r.startDate, r.endDate, a.leaveWorkingDaysPerWeek)) out.add(iso(dt));
  return out;
}

type EngineDeductionInput = NonNullable<Parameters<typeof calculateEmployeePayroll>[0]["deductions"]>[number];

/**
 * Recurring deduction rules (Global / Location / Individual, see RecurringDeductionRule) that
 * apply to this employee this period. GLOBAL applies to every paid employee; LOCATION applies if
 * the employee worked any day at that beat; INDIVIDUAL applies only to the named employee.
 * A rule being active/effective IS the authorization, so it always passes the engine's
 * authority-reference check.
 */
function recurringDeductionsFor(
  a: Assembled,
  employeeId: string,
  days: WorkDay[],
  totalEarnings: number,
): EngineDeductionInput[] {
  const beatIds = new Set(days.map((d) => d.beatId).filter((x): x is string => Boolean(x)));
  const applicable = a.recurringDeductionRules.filter((r) => {
    if (r.scope === "GLOBAL") return true;
    if (r.scope === "LOCATION") return r.beatId !== null && beatIds.has(r.beatId);
    return r.employeeId === employeeId;
  });
  return applicable.map((r) => ({
    id: r.id,
    type: r.code,
    amount:
      r.calcType === "PERCENTAGE_OF_GROSS"
        ? percentOfAmount(totalEarnings, num(r.percentage))
        : num(r.fixedAmount),
    authorityReference: r.code,
    reason: r.reason,
  }));
}

function overridesFor(a: Assembled, employeeId: string): ComponentOverride[] {
  return overridesForEmployee(a.overrides, employeeId);
}

/** The stored hourly pay lines of one person's record, and the marks of the approved pieces they were worked from (so a later supplementary payroll pays only what no payroll has paid). */
function hourlyRowsFor(orgId: string, runId: string, recordId: string, employeeId: string, res: EngineResult, names: ReadonlyMap<string, { clientName: string; beatName: string }>) {
  const lines: Prisma.HourlyPayLineCreateManyInput[] = [];
  const pieces: Prisma.HourlyPayPieceCreateManyInput[] = [];
  const allowances: Prisma.HourlyAllowanceLineCreateManyInput[] = [];
  for (const seg of res.segments)
    for (const x of seg.hourly?.allowances ?? [])
      allowances.push({
        organizationId: orgId,
        runId,
        recordId,
        employeeId,
        kind: x.kind,
        clientId: seg.clientId,
        contractId: seg.contractId,
        beatId: seg.beatId,
        clientName: (seg.beatId && names.get(seg.beatId)?.clientName) || null,
        siteName: (seg.beatId && names.get(seg.beatId)?.beatName) || null,
        structureCode: seg.rate.structure.code,
        baseAmount: x.baseKobo === undefined ? null : koboToString(asKobo(x.baseKobo)),
        pct: x.pct ?? null,
        leaveBasis: x.basis ?? null,
        minutes: x.minutes ?? null,
        ...(x.breakdown ? { breakdown: x.breakdown as Prisma.InputJsonObject } : {}),
        rate: x.rate ?? null,
        dates: x.dates ?? [],
        amount: koboToString(asKobo(x.amountKobo)),
      });
  for (const seg of res.segments)
    for (const l of seg.hourly?.lines ?? []) {
      lines.push({
        organizationId: orgId,
        runId,
        recordId,
        employeeId,
        clientId: seg.clientId,
        contractId: seg.contractId,
        beatId: seg.beatId,
        clientName: (seg.beatId && names.get(seg.beatId)?.clientName) || null,
        siteName: (seg.beatId && names.get(seg.beatId)?.beatName) || null,
        structureCode: seg.rate.structure.code,
        dayClass: l.dayClass,
        minutes: l.minutes,
        rateId: l.rateId ?? null,
        rate: l.rate,
        amount: koboToString(asKobo(l.amountKobo)),
        entryIds: l.entryIds ?? [],
      });
      for (const segmentId of l.segmentIds ?? []) pieces.push({ organizationId: orgId, runId, recordId, employeeId, segmentId, kind: "PAID" });
    }
  return { lines, pieces, allowances };
}

// ───────────────────────────── Run payroll ─────────────────────────────

/**
 * Calculates (or recalculates) the REGULAR payroll for an OPEN period. May be repeated any number
 * of times while the period is open — after new activations, joiners, leavers, movements,
 * overtime, arrears, penalties or salary adjustments.
 */
export async function runPayroll(ctx: Ctx, periodId: string) {
  assertCan(ctx, "payroll.run");
  const r = await calculatePayroll(ctx, periodId, null);
  if ("preview" in r) throw new Error("A payroll was asked for and a billing preview came back."); // cannot happen: no preview was asked for
  return r;
}

/** Asks for the client-billing preview instead of a saved payroll: only the people with days at this client are worked out, and nothing is written. */
interface BillingPreviewRequest {
  clientId: string;
}

/**
 * The payroll calculation, in one place. Asked for a payroll (`preview` null) it calculates and saves the run, exactly as always. Asked for a billing preview it does the SAME calculation for the people who
 * have days at one client and returns before anything is saved: no run, record, allocation, audit row, tax or ledger entry. A preview is a reading, so a locked or frozen period is fine and the verification
 * of the statutory rules (which guards pay) is not asked for; the payroll set-up the calculation needs is still required, because it is the same calculation.
 */
async function calculatePayroll(ctx: Ctx, periodId: string, preview: BillingPreviewRequest | null) {
  const period = await db.payrollPeriod.findFirst({ where: { id: periodId, organizationId: ctx.orgId } });
  if (!period) throw new BusinessError("Payroll period not found.");
  if (!preview) {
    if ((FROZEN_STATUSES as readonly string[]).includes(period.status))
      throw new BusinessError(
        `Payroll for ${period.name} is ${period.status.toLowerCase()} and cannot be recalculated. Use a supplementary payroll for corrections.`,
      );
    await enforceVerifiedRules(ctx, period.endDate, "calculate"); // rule 3: not on a statutory rule HR and Finance have not verified
  }

  let run = await currentRun(ctx, periodId);
  const a = await assemble(ctx, period, { runId: run?.id });
  // a billing preview works out only the people who have days at the client (all of their days, so each person's paid-days basis and split between sites are exactly as in the payroll)
  const atClient = new Set<string>();
  if (preview) {
    for (const w of a.work) if (w.clientId === preview.clientId) atClient.add(w.employeeId);
    a.employees = a.employees.filter((e) => atClient.has(e.id));
  }
  const issues: Issue[] = [];
  type Row = { emp: Assembled["employees"][number]; res: EngineResult };
  const rows: Row[] = [];
  let holidaysUnconfirmed = false;

  // paid sick days (H14 piece 2): approved spells of sickness of people paid by the hour, at their average daily hours x the weekday rate
  const sickPay = await loadSickPay(db, {
    orgId: ctx.orgId,
    period,
    months: a.rules.hourlyAverageMonths,
    average: { basis: a.rules.hourlyAverageBasis, counted: new Set(a.rules.hourlyAverageCounted) },
    sickDaysPerYear: a.sickDaysPerYear,
    workingDaysPerWeek: a.leaveWorkingDaysPerWeek,
    rates: a.hourly.rates,
    structureFor: (q) => a.book.structureFor(q.contractId, q.categoryId, new Date(`${q.date}T00:00:00Z`)),
    namesOf: (beatId) => a.hourly.names.get(beatId) ?? { clientName: "", beatName: "" },
    people: new Map(a.employees.map((x) => [x.id, { categoryId: x.categoryId, label: `${x.employeeNumber} ${fullName(x)}` }])),
  });
  // paid public holidays not worked (H14 piece 3): at the average daily hours x the weekday rate, for people paid by the hour
  const holidayPay = await loadHolidayPay(db, {
    orgId: ctx.orgId,
    period,
    months: a.rules.hourlyAverageMonths,
    average: { basis: a.rules.hourlyAverageBasis, counted: new Set(a.rules.hourlyAverageCounted) },
    workingDaysPerWeek: a.leaveWorkingDaysPerWeek,
    eligibilityMonths: a.leaveEligibilityMonths,
    rates: a.hourly.rates,
    structureFor: (q) => a.book.structureFor(q.contractId, q.categoryId, new Date(`${q.date}T00:00:00Z`)),
    namesOf: (beatId) => a.hourly.names.get(beatId) ?? { clientName: "", beatName: "" },
    people: new Map(a.employees.filter((x) => a.hourly.compByEmp.has(x.id)).map((x) => [x.id, { categoryId: x.categoryId, label: `${x.employeeNumber} ${fullName(x)}`, employmentDate: x.employmentDate, exitDate: x.exitDate, comp: a.hourly.compByEmp.get(x.id)! }])),
  });
  // sick days already paid by a final payroll on a spell HR has since cancelled: one critical finding, in the first payroll calculated after the cancellation (no negative pay is ever made)
  const withdrawnSick = await loadWithdrawnSickPay(db, { orgId: ctx.orgId, currentRunId: run?.id });
  for (const w of withdrawnSick) issues.push({ employeeId: w.employeeId, category: w.category, severity: w.severity, code: w.code, message: w.message });
  // approved holiday adjustments (a holiday paid as not worked, then worked): the net difference is paid ONCE, by the earliest open period after the one that paid the day (docs/plans/hourly-holiday-adjustment-plan.md, piece B)
  const adjustments = await loadAdjustmentPay(db, {
    orgId: ctx.orgId,
    period,
    currentRunId: run?.id,
    structureFor: (q) => a.book.structureFor(q.contractId, q.categoryId, new Date(`${q.date}T00:00:00Z`)),
    namesOf: (beatId) => a.hourly.names.get(beatId) ?? { clientName: "", beatName: "" },
    people: new Map(a.employees.map((x) => [x.id, { categoryId: x.categoryId, label: `${x.employeeNumber} ${fullName(x)}` }])),
    recoveryOn: await holidayRecoveryEnabled(ctx.orgId),
  });
  // overpaid holiday pay to recover from this payroll (piece C2): empty unless the company's recovery switch is on, and only for the earliest open period that may take it
  const recovery = await loadRecoveryBalances(db, { orgId: ctx.orgId, period, currentRunId: run?.id });
  const recoveredFor = new Set<string>();
  const savedCuts: SavedCut[] = [];
  for (const f of adjustments.findings) issues.push({ employeeId: f.employeeId, category: f.category, severity: f.severity, code: f.code, message: f.message });
  const piecesByEmp = new Map<string, typeof a.hourly.pieces>();
  for (const p of a.hourly.pieces) {
    const own = piecesByEmp.get(p.employeeId);
    if (own) own.push(p);
    else piecesByEmp.set(p.employeeId, [p]);
  }
  // the statutory minimum wage warning (docs/plans/minimum-wage-pay-warning.md): null when the company has switched the requirement off or holds no rule in force on the last day of the period. Regular payrolls only.
  const minimumWageCheck = await minimumWagePayCheckFor(ctx.orgId, period.endDate);
  for (const emp of a.employees) {
    let days = workDaysFor(a, emp.id);
    const exited = EXITED.includes(emp.status);
    // Pay-rate employees (office staff/supervisors) without a work register: pay for employment days.
    if (!days.length && !exited) {
      const hasPayRate =
        a.book.employeePayRate(emp.id, period.endDate) || a.book.employeePayRate(emp.id, period.startDate);
      if (hasPayRate) {
        const from = emp.employmentDate > period.startDate ? emp.employmentDate : period.startDate;
        const to = emp.exitDate && emp.exitDate < period.endDate ? emp.exitDate : period.endDate;
        days = eachDay(from, to).map((dt) => ({
          date: dt,
          clientId: null,
          clientName: "Head Office",
          contractId: null,
          beatId: null,
          beatName: emp.department?.name ?? "Head Office",
          categoryId: emp.categoryId,
          status: "PRESENT" as const,
          overtimeHours: 0,
        }));
      }
    }
    // a person paid by the hour on a day is never paid monthly for it (the work register defaults a present day to 12 hours, and a monthly rate may exist): those days are dropped from the monthly days
    const hourlyComp = a.hourly.compByEmp.get(emp.id);
    if (hourlyComp?.length) days = days.filter((x) => !isHourlyOn(hourlyComp, x.date));
    // unpaid leave (approved): its working days are not paid days, whether the person is on the work register or on a personal pay rate
    const unpaid = unpaidDatesFor(a, emp.id);
    if (unpaid.size) days = days.filter((x) => !unpaid.has(iso(x.date)));
    // the paid-days basis agreed for the contract(s) the person worked on (the basis in force at the start of the pay month applies to the whole month); none: the company's rule, as before
    const contractIds = days.map((x) => x.contractId).filter((x): x is string => Boolean(x));
    const basis = employeeProration(a.payBases as BasisRow[], contractIds, period.startDate);
    const setting = basis.kind === "ok" ? basis.setting : null;
    if (basis.kind === "mixed")
      issues.push({
        employeeId: emp.id,
        category: "ATTENDANCE",
        severity: "WARNING",
        code: "BASIS_MIXED",
        requiresExplanation: true,
        message: `${emp.employeeNumber} ${fullName(emp)} worked on contracts with different paid-days bases in ${period.name}, so was paid on the company's rule. Check the pay and explain it.`,
      });
    if (setting?.excludePublicHolidays && !a.holidaysConfirmed) holidaysUnconfirmed = true;
    const proration = monthProration(period.year, period.month, setting, { companyBasisDays: a.basisDays, leaveWorkingDaysPerWeek: a.leaveWorkingDaysPerWeek, holidays: a.holidays });
    // hourly earnings: the person's approved hours priced at the approved rates, each site split by its own salary structure; anything that cannot be priced is not paid and is reported
    let he: ReturnType<typeof buildHourlyEarnings> = { sites: [], unresolved: [], totalMinutes: 0, pricedMinutes: 0 };
    const myPieces = piecesByEmp.get(emp.id);
    if (myPieces?.length) {
      try {
        he = buildHourlyEarnings(emp.id, myPieces, a.hourly.rates, {
          categoryOf: () => emp.categoryId,
          structureFor: (q) => a.book.structureFor(q.contractId, q.categoryId, new Date(`${q.date}T00:00:00Z`)),
          namesOf: (beatId) => a.hourly.names.get(beatId) ?? { clientName: "", beatName: "" },
          leaveEligibleFrom: iso(addMonths(emp.employmentDate, a.leaveEligibilityMonths)),
        });
        // the leave pay: a percentage added to every hour worked from the day the service period for annual leave is complete (H14); each site uses its contract rate's own percentage when it has one, else the company's; 0 = none
        const leavePct = leavePctOfSite(a.book, emp.categoryId, a.rules.hourlyLeavePct);
        // a structure with no Basic component cannot give the Basic part: that leave pay is not paid and a blocking finding says so
        for (const s of leaveWithoutBasic(he.sites, leavePct, a.rules.hourlyLeaveBasis)) issues.push(leaveNoBasicFinding(emp.id, `${emp.employeeNumber} ${fullName(emp)}`, period.name, s));
        he = { ...he, sites: addLeavePay(he.sites, leavePct, a.rules.hourlyLeaveBasis) };
      } catch (e) {
        // two approved rates in force at the same level (the services prevent it): this person's hourly hours are not paid and a blocking finding says why; the rest of the payroll is worked
        issues.push(hourlyRateConflict(emp.id, `${emp.employeeNumber} ${fullName(emp)}`, period.name, e instanceof Error ? e.message : ""));
      }
    }
    const sick = sickPay.get(emp.id);
    if (sick) {
      he = { ...he, sites: mergeAllowanceSites(he.sites, sick.sites) };
      issues.push(...sick.findings);
    }
    const holiday = holidayPay.get(emp.id);
    if (holiday) {
      he = { ...he, sites: mergeAllowanceSites(he.sites, holiday.sites) };
      issues.push(...holiday.findings);
    }
    const adjusted = adjustments.pay.get(emp.id);
    if (adjusted) he = { ...he, sites: mergeAllowanceSites(he.sites, adjusted) };
    for (const f of hourlyFindings({
      employeeId: emp.id,
      label: `${emp.employeeNumber} ${fullName(emp)}`,
      periodName: period.name,
      unresolved: he.unresolved,
      waiting: a.hourly.waitingByEmp.get(emp.id),
      doubtful: a.hourly.doubtfulByEmp.get(emp.id),
      monthlyRateWhileHourly: monthlyRateWhileHourly(hourlyComp, (day) => Boolean(a.book.employeePayRate(emp.id, day)), period.startDate, period.endDate),
    }))
      issues.push(f);
    // approved annual leave on days they are paid by the hour is not paid: a warning, so nobody is surprised on pay day (H14 piece 0)
    const leaveFinding = hourlyLeaveFinding({ employeeId: emp.id, label: `${emp.employeeNumber} ${fullName(emp)}`, periodName: period.name, leavePct: a.rules.hourlyLeavePct, dates: hourlyLeaveDates(hourlyComp, a.annualLeave.filter((r) => r.employeeId === emp.id), a.leaveWorkingDaysPerWeek, { from: period.startDate, to: period.endDate }) });
    if (leaveFinding) issues.push(leaveFinding);
    const ot = a.overtime.filter((o) => o.employeeId === emp.id);
    const arr = a.arrears.filter((x) => x.employeeId === emp.id);
    const oth = a.others.filter((x) => x.employeeId === emp.id);
    const ded = a.deductions.filter((x) => x.employeeId === emp.id);
    if (!days.length && !ot.length && !arr.length && !oth.length && !he.sites.length) {
      if (!exited && ["ACTIVE", "ON_LEAVE"].includes(emp.status))
        issues.push({
          employeeId: emp.id,
          category: "ATTENDANCE",
          severity: "WARNING",
          code: "NO_ATTENDANCE",
          message: `${emp.employeeNumber} ${fullName(emp)} has no work register records for ${period.name} and was not paid.`,
        });
      continue;
    }
    const adHocDeductions: EngineDeductionInput[] = ded.map((x) => ({
      id: x.id,
      type: x.deductionType,
      amount: num(x.amount),
      authorityReference: x.authorityReference,
      reason: x.reason,
    }));
    const buildInput = (deductions: EngineDeductionInput[]) => ({
      basisDays: proration.basisDays,
      nonProratedDates: proration.nonProratedDates,
      days,
      hourly: he.sites,
      resolveRate: (day: WorkDay) => a.book.resolve(emp.id, day),
      businessLineFor: (contractId: string | null) => a.book.businessLineOf(contractId),
      employerCostRule: a.employerCosts,
      overrides: overridesFor(a, emp.id),
      overtime: ot.map((o) => ({
        id: o.id,
        beatId: o.beatId,
        clientId: o.clientId,
        contractId: o.contractId,
        hours: num(o.hours),
        amount: num(o.amount),
      })),
      arrears: arr.map((x) => ({
        id: x.id,
        grossImpact: num(x.grossImpact),
        pensionableImpact: num(x.pensionableImpact),
      })),
      otherEarnings: oth.map((x) => ({ id: x.id, name: x.name, amount: num(x.amount), taxable: x.taxable })),
      deductions,
      pension: {
        employeeRate: a.pension.employeeRate,
        employerRate: a.pension.employerRate,
        version: a.pension.version,
      },
      nhfEmployeeRatePct: emp.nhfContributes ? a.rules.nhfEmployeeRatePct : 0, // voluntary: only an employee who chose it
      minTakeHomePct: a.rules.minTakeHomePctOfGross,
      taxRule: a.tax.def,
      annualRent: emp.annualRent ? num(emp.annualRent) : 0,
    });
    let res = calculateEmployeePayroll(buildInput(adHocDeductions));
    // Recurring deduction rules (Global/Location/Individual) need this pass's totalEarnings to
    // compute a percentage-of-gross amount, so — only when at least one applies — recalculate
    // once more with them included. Pure/cheap function; a second pass costs nothing meaningful.
    const recurring = recurringDeductionsFor(a, emp.id, days, res.totalEarnings);
    if (recurring.length) res = calculateEmployeePayroll(buildInput([...adHocDeductions, ...recurring]));
    // recovery of overpaid holiday pay (piece C2): after PAYE, pension, NHF and the other deductions are known, the person's overpayments share the room under the cap (the payroll rule's percentage of total earnings, less the other deductions) and
    // the room that keeps net pay at zero or above, oldest holiday first; each cut is a Recovery deduction and the rest stays owed for the next payroll
    const owedHere = recovery.get(emp.id);
    if (owedHere?.length) {
      recoveredFor.add(emp.id);
      const plan = planRecovery({
        items: owedHere.map((x) => ({ id: x.adjustmentId, balanceKobo: x.balanceKobo })),
        totalEarningsKobo: koboFromNaira(res.totalEarnings),
        capPct: a.rules.maxDeductionPctOfGross,
        otherDeductionsKobo: koboFromNaira(res.otherDeductions),
        statutoryKobo: sumKobo([koboFromNaira(res.paye.paye), koboFromNaira(res.employeePension), koboFromNaira(res.employeeNhf)]),
      });
      const takes: EngineDeductionInput[] = [];
      for (const cut of plan) {
        const item = owedHere.find((x) => x.adjustmentId === cut.id)!;
        const after = subKobo(cut.balanceKobo, cut.takenKobo);
        savedCuts.push({ employeeId: emp.id, adjustmentId: cut.id, date: item.date, takenKobo: cut.takenKobo, balanceAfterKobo: after });
        if (cut.takenKobo > 0) takes.push({ id: cut.id, type: "RECOVERY", amount: koboToNumber(cut.takenKobo), authorityReference: `HOLIDAY-ADJUSTMENT ${cut.id}`, reason: `holiday adjustment (${item.date})${after > 0 ? `; NGN ${koboToString(after)} still owed` : ""}${item.noticeGivenOn ? `; told on ${item.noticeGivenOn}` : ""}` });
        if (after > 0) issues.push(recoveryFinding({ employeeId: emp.id, label: `${emp.employeeNumber} ${fullName(emp)}`, date: item.date, takenKobo: cut.takenKobo, balanceAfterKobo: after, limitedBy: cut.limitedBy, periodName: period.name }));
      }
      if (takes.length) res = calculateEmployeePayroll(buildInput([...adHocDeductions, ...recurring, ...takes]));
    }
    // the minimum-pay warning (H13): a person paid only by the hour who earned less from hours than the figure in the payroll rules (0 = no check). A warning only: pay is not blocked and not changed.
    if (a.rules.hourlyMinMonthlyPayKobo > 0 && he.sites.length && res.monthlyGross === 0) {
      const f = minimumPayFinding({ employeeId: emp.id, label: `${emp.employeeNumber} ${fullName(emp)}`, periodName: period.name, hourlyGross: sumKobo(he.sites.flatMap((s) => [...s.lines.map((l) => asKobo(l.amountKobo)), ...(s.allowances ?? []).map((x) => asKobo(x.amountKobo))])), minimum: a.rules.hourlyMinMonthlyPayKobo });
      if (f) issues.push(f);
    }
    // pay below the statutory minimum wage: a WARNING only, judged on the full-month rate. It never changes or blocks pay.
    const belowMinimumWage = minimumWageCheck?.({ employeeId: emp.id, label: `${emp.employeeNumber} ${fullName(emp)}`, categoryCode: emp.category?.code ?? null, overrides: overridesFor(a, emp.id) }, res);
    if (belowMinimumWage) issues.push(belowMinimumWage);
    rows.push({ emp, res });
  }

  for (const [employeeId, items] of recovery) {
    if (recoveredFor.has(employeeId)) continue;
    const who = a.employees.find((x) => x.id === employeeId) ?? (await db.employee.findFirst({ where: { id: employeeId, organizationId: ctx.orgId }, select: { employeeNumber: true, firstName: true, middleName: true, lastName: true } }));
    for (const item of items) issues.push(recoveryNoPayFinding({ employeeId, label: who ? `${who.employeeNumber} ${fullName(who)}` : "A person", date: item.date, balanceKobo: item.balanceKobo, periodName: period.name }));
  }
  if (holidaysUnconfirmed)
    issues.push({
      employeeId: null,
      category: "ATTENDANCE",
      severity: "CRITICAL",
      code: "HOLIDAYS_UNCONFIRMED",
      message: `A contract that excludes public holidays is being paid for ${period.name}, but the company's public holidays for ${period.year} have not been confirmed. Confirm them (Payroll > Pay setup > Public holidays) and recalculate.`,
    });
  // paid holidays not worked depend on the company's list of public holidays: say so once when the year's list is not confirmed and people are paid by the hour
  if (!a.holidaysConfirmed && a.hourly.compByEmp.size > 0)
    issues.push({ employeeId: null, category: "ATTENDANCE", severity: "WARNING", code: "HOURLY_HOLIDAY_PAY_UNCONFIRMED", message: `The company's public holidays for ${period.year} have not been confirmed, so pay for public holidays not worked, for staff paid by the hour, may be missing from ${period.name}. Confirm them (Payroll > Pay setup > Public holidays) and calculate again.` });
  if (preview) {
    // the findings that are about the people at this client (the company-wide ones raised in the loop above are about them too); nothing is saved
    const mine = issues.filter((i) => (i.employeeId ? atClient.has(i.employeeId) : i.code === "HOLIDAYS_UNCONFIRMED"));
    return { preview: true as const, period: { id: period.id, name: period.name, year: period.year, month: period.month }, rows, issues: mine };
  }
  issues.push(...(await validate(ctx, period, a, rows)));

  const totals = summarize(rows.map((r) => r.res));
  const result = await db.$transaction(
    async (tx) => {
      const isRecalc = Boolean(run);
      const statusBefore = run?.status ?? null;
      if (!run) {
        run = await tx.payrollRun.create({
          data: {
            organizationId: ctx.orgId,
            periodId,
            runNumber: 1,
            type: "REGULAR",
            status: "DRAFT",
            description: `${period.name} regular payroll`,
          },
        });
      }
      const runId = run.id;
      // the cancelled spells this payroll has reported are marked, so no later payroll repeats the finding
      if (withdrawnSick.length) await tx.sickSpell.updateMany({ where: { id: { in: withdrawnSick.map((w) => w.spellId) }, organizationId: ctx.orgId }, data: { overpaymentRunId: runId } });
      // the holiday adjustments this payroll paid are marked applied (once), with this run, and audited
      await markAdjustmentsApplied(ctx, tx, runId, adjustments.toApply);
      // overrides and written explanations survive a recalculation, for findings that read exactly the same
      const keptOverrides = await tx.payrollValidationIssue.findMany({ where: { runId, OR: [{ overridden: true }, { explanation: { not: null } }, { policyRef: { not: null } }] } });
      await tx.payrollValidationIssue.deleteMany({ where: { runId } });
      await tx.payrollRecord.deleteMany({ where: { runId } });

      const recordData: Prisma.PayrollRecordCreateManyInput[] = [];
      const allocData: Prisma.PayrollAllocationCreateManyInput[] = [];
      const hourlyData: Prisma.HourlyPayLineCreateManyInput[] = [];
      const allowanceData: Prisma.HourlyAllowanceLineCreateManyInput[] = [];
      const pieceData: Prisma.HourlyPayPieceCreateManyInput[] = [];
      for (const { emp, res } of rows) {
        const id = randomUUID();
        recordData.push(recordRow(ctx.orgId, runId, id, emp, res, a.tax.def.code + "@" + a.tax.def.version));
        // the hourly pay lines, and which approved pieces of shifts this payroll paid, so a supplementary payroll pays only what it did not (H22)
        const hr = hourlyRowsFor(ctx.orgId, runId, id, emp.id, res, a.hourly.names);
        hourlyData.push(...hr.lines);
        allowanceData.push(...hr.allowances);
        pieceData.push(...hr.pieces);
        for (const al of res.allocations)
          allocData.push({
            id: randomUUID(),
            organizationId: ctx.orgId,
            runId,
            recordId: id,
            employeeId: emp.id,
            clientId: al.clientId,
            contractId: al.contractId,
            beatId: al.beatId,
            days: al.days,
            grossAmount: al.grossAmount,
            overtimeAmount: al.overtimeAmount,
            employerPension: al.employerPension,
            clientBilling: al.clientBilling,
            managementShare: al.managementShare,
            itf: al.itf,
            nsitf: al.nsitf,
            nhfMedical: al.nhfMedical,
            insurance: al.insurance,
            uniformKits: al.uniformKits,
            recruitmentTraining: al.recruitmentTraining,
            leaveReliever: al.leaveReliever,
            outsourcingLeaveAllowance: al.outsourcingLeaveAllowance,
            businessCosts: al.businessCosts,
            netAmount: al.netAmount,
          });
      }
      if (recordData.length) await tx.payrollRecord.createMany({ data: recordData });
      if (allocData.length) await tx.payrollAllocation.createMany({ data: allocData });
      if (hourlyData.length) await tx.hourlyPayLine.createMany({ data: hourlyData });
      if (allowanceData.length) await tx.hourlyAllowanceLine.createMany({ data: allowanceData });
      await tx.hourlyPayPiece.deleteMany({ where: { runId } }); // a recalculation starts again (the records above were deleted, and their marks with them; any that had no record go too)
      await saveHourlyPieces(tx, pieceData);
      // the recoveries this payroll took, linked to the run and each person's record (a payroll calculated again replaces its own cuts)
      await saveRecoveryCuts(ctx, tx, runId, new Map(recordData.map((r) => [r.employeeId, r.id as string])), savedCuts);

      // a payroll that PAYS hourly pay or takes a recovery in a production company without that policy's legal review recorded as approved says so (legal governance, piece G2); one that pays neither is never touched
      issues.push(...(await payrollPolicyFindings(ctx.orgId, { hourlyInUse: hourlyData.length + allowanceData.length > 0, recoveryInUse: savedCuts.length > 0 }, tx)).map((f) => ({ employeeId: null, category: f.category, severity: f.severity, code: f.code, message: f.message, policyRef: f.policyRef, recommendedAction: f.recommendedAction })));
      const overrideKey = (i: { code: string; employeeId: string | null; message: string }) =>
        `${i.code}|${i.employeeId ?? ""}|${i.message}`;
      const kept = new Map(keptOverrides.map((k) => [overrideKey(k), k]));
      // a compliance finding keeps the owner and the follow-up the earlier finding for the same policy had (legal governance, piece G4); a new one starts OPEN
      const withFollowUp = carryOverFollowUp(
        issues,
        keptOverrides.map((k) => ({ policyRef: k.policyRef, assignedTo: k.assignedTo, assignedToUserId: k.assignedToUserId, assignedAt: k.assignedAt, followUp: k.followUp, followUpNote: k.followUpNote, followUpBy: k.followUpBy, followUpByUserId: k.followUpByUserId, followUpAt: k.followUpAt })),
      );
      if (issues.length)
        await tx.payrollValidationIssue.createMany({
          data: withFollowUp.map((i) => {
            const k = kept.get(overrideKey(i));
            return {
              organizationId: ctx.orgId,
              runId,
              employeeId: i.employeeId,
              category: i.category,
              severity: i.severity,
              code: i.code,
              message: i.message,
              overridden: Boolean(k?.overridden),
              overrideReason: k?.overrideReason ?? null,
              overriddenBy: k?.overriddenBy ?? null,
              requiresExplanation: Boolean(i.requiresExplanation),
              explanation: k?.explanation ?? null,
              explainedBy: k?.explainedBy ?? null,
              explainedByUserId: k?.explainedByUserId ?? null,
              explainedAt: k?.explainedAt ?? null,
              policyRef: i.policyRef,
              recommendedAction: i.policyRef ? i.recommendedAction ?? null : null,
              assignedTo: i.assignedTo,
              assignedToUserId: i.assignedToUserId,
              assignedAt: i.assignedAt,
              followUp: i.followUp,
              followUpNote: i.followUpNote,
              followUpBy: i.followUpBy,
              followUpByUserId: i.followUpByUserId,
              followUpAt: i.followUpAt,
            };
          }),
        });

      // Attach arrears to this run so they're not double-paid.
      const arrearsIds = rows.flatMap((r) =>
        a.arrears.filter((x) => x.employeeId === r.emp.id).map((x) => x.id),
      );
      if (arrearsIds.length)
        await tx.arrears.updateMany({
          where: { id: { in: arrearsIds }, organizationId: ctx.orgId },
          data: { processedRunId: runId, processedPeriodId: period.id },
        });

      const updated = await tx.payrollRun.update({
        where: { id: runId },
        data: {
          status: "CALCULATED",
          taxRuleVersion: `${a.tax.def.code}@${a.tax.def.version}`,
          pensionRuleVersion: a.pension.version,
          ...totals,
          calculatedBy: ctx.name,
          calculatedAt: new Date(),
          calculationCount: { increment: 1 },
          // new figures: whoever calculates them is a preparer, and nothing signed off on the old ones stands
          preparedByUserIds: Array.from(new Set([...run.preparedByUserIds, ctx.userId])),
          submittedBy: null,
          submittedByUserId: null,
          submittedAt: null,
          approvedBy: null,
          approvedByUserId: null,
          approvedAt: null,
          reconciledBy: null,
          reconciledByUserId: null,
          reconciledAt: null,
          reconciliationNote: null,
          reviewedBy: null,
          reviewedByUserId: null,
          reviewedAt: null,
          selfReviewed: false,
          selfApprovedException: false,
        },
      });
      // figures calculated again: an exception asked for on the old ones no longer applies, and an approval given under one is withdrawn
      if (isRecalc) await withdrawExceptionsForRun(ctx, runId, "The payroll was recalculated, so the figures the owner acknowledged no longer stand.", tx);
      await tx.payrollPeriod.update({ where: { id: period.id }, data: { status: "PENDING_VALIDATION" } });
      if (!isRecalc) await recordRunStatus(tx, ctx, { runId, from: null, to: "DRAFT" });
      await recordRunStatus(tx, ctx, { runId, from: isRecalc ? statusBefore : "DRAFT", to: "CALCULATED", reason: isRecalc ? "Recalculated" : null });
      await logAudit(
        ctx,
        {
          action: isRecalc ? "PAYROLL_RECALCULATION" : "PAYROLL_CALCULATION",
          entity: "PayrollRun",
          entityId: runId,
          newValue: {
            period: period.name,
            employees: rows.length,
            gross: totals.totalGross,
            net: totals.totalNet,
            issues: issues.length,
          },
        },
        tx,
      );
      return updated;
    },
    // the save of a whole payroll is one transaction. 3,000 people paid by the hour (90,000 shifts) took 128 s to save when first measured on a cold database (docs/plans/hourly-payroll-phase4c-performance-explain-back.md), over the old 2-minute limit, so the payroll was rolled back; 5 minutes keeps a wide margin inside the 10-minute rule for a whole payroll
    { timeout: 300_000 },
  );
  return result;
}

/**
 * What payroll would bill one client for a month, from the days recorded now: payroll's own calculation for the people who have days at the client (their paid-days basis, holidays, unpaid leave and part
 * months all as payroll applies them), added up per contract and category exactly as a saved payroll's invoice figures are. Read-only; used to invoice a month from locked attendance (E3b).
 * `blocking` lists the critical findings that make the figure unreliable (an invoice must not be made while any stand); `warnings` the rest.
 */
export async function payrollBillingPreview(ctx: Ctx, periodId: string, clientId: string) {
  assertCan(ctx, "payment.manage");
  const client = await db.client.findFirst({ where: { id: clientId, organizationId: ctx.orgId }, select: { id: true, name: true } });
  if (!client) throw new BusinessError("Client not found.");
  const r = await calculatePayroll(ctx, periodId, { clientId });
  if (!("preview" in r)) throw new Error("A billing preview was asked for and a payroll came back."); // cannot happen
  const contracts = new Map(
    (await db.contract.findMany({ where: { organizationId: ctx.orgId, clientId }, include: { client: true } })).map((c) => [c.id, c]),
  );
  const allocs: AllocationForLines[] = [];
  const people: Array<{ employeeId: string; contractId: string | null; categoryName: string; clientBilling: number }> = [];
  for (const { emp, res } of r.rows)
    for (const al of res.allocations) {
      const contract = al.contractId ? contracts.get(al.contractId) : undefined;
      if (!contract) continue; // not at this client
      allocs.push({ ...al, employeeId: emp.id, contract, record: { categoryName: emp.category.name } });
      if (al.clientBilling > 0) people.push({ employeeId: emp.id, contractId: al.contractId, categoryName: emp.category.name, clientBilling: al.clientBilling });
    }
  return {
    period: r.period,
    client,
    contracts: contractLinesFrom(allocs),
    people,
    blocking: r.issues.filter((i) => i.severity === "CRITICAL").map((i) => i.message),
    warnings: r.issues.filter((i) => i.severity !== "CRITICAL").map((i) => i.message),
  };
}

function recordRow(
  orgId: string,
  runId: string,
  id: string,
  emp: {
    id: string;
    employeeNumber: string;
    firstName: string;
    middleName: string | null;
    lastName: string;
    category: { name: string };
    department: { name: string } | null;
    bankName: string | null;
    accountNumber: string | null;
    accountName: string | null;
    pensionPin: string | null;
    pfa: string | null;
    taxId: string | null;
    stateOfResidence: string | null;
  },
  res: EngineResult,
  taxVersion: string,
): Prisma.PayrollRecordCreateManyInput {
  return {
    id,
    organizationId: orgId,
    runId,
    employeeId: emp.id,
    employeeNumber: emp.employeeNumber,
    employeeName: fullName(emp),
    categoryName: emp.category.name,
    departmentName: emp.department?.name ?? null,
    bankName: emp.bankName,
    accountNumber: emp.accountNumber,
    accountName: emp.accountName,
    pensionPin: emp.pensionPin,
    pfa: emp.pfa,
    taxId: emp.taxId,
    payeState: normaliseState(emp.stateOfResidence),
    basisDays: res.basisDays,
    daysWorked: res.daysWorked,
    daysAbsent: res.daysAbsent,
    suspensionDays: res.suspensionDays,
    overtimeHours: res.overtimeHours,
    monthlyGross: res.monthlyGross,
    earnedGross: res.earnedGross,
    overtimeAmount: res.overtimeAmount,
    arrearsAmount: res.arrearsAmount,
    otherEarnings: res.otherEarnings,
    totalEarnings: res.totalEarnings,
    pensionBase: res.pensionBase,
    employeePension: res.employeePension,
    employerPension: res.employerPension,
    taxableIncome: res.taxableIncome,
    paye: res.paye.paye,
    otherDeductions: res.otherDeductions,
    totalDeductions: res.totalDeductions,
    netPay: res.netPay,
    clientBilling: res.clientBilling,
    managementShare: res.managementShare,
    employerCost: res.employerCost,
    itfAmount: res.itfAmount,
    nsitfAmount: res.nsitfAmount,
    nhfMedicalAmount: res.nhfMedicalAmount,
    insuranceAmount: res.insuranceAmount,
    uniformKitsAmount: res.uniformKitsAmount,
    recruitmentTrainingAmount: res.recruitmentTrainingAmount,
    leaveRelieverAmount: res.leaveRelieverAmount,
    outsourcingLeaveAllowanceAmount: res.outsourcingLeaveAllowanceAmount,
    totalEmployerAddOns: res.totalEmployerAddOns,
    businessLine: res.businessLine,
    taxRuleVersion: taxVersion,
    hasOverride: res.hasOverride,
    lines: toJson(res.lines),
    locations: toJson(res.locations),
    calcTrace: toJson({
      segments: res.segments.map((s) => ({
        beat: s.beatName,
        client: s.clientName,
        paidDays: s.paidDays,
        factor: roundPlaces(s.factor, 4),
        agreedRate: s.rate.agreedRate,
        sharePct: s.rate.operativeSharePct,
        monthlyGross: s.rate.monthlyGross,
        structure: s.rate.structure.name,
        ...(s.hourly ? { hourly: true } : {}),
        gross: s.gross,
        clientBilling: s.clientBilling,
        managementShare: s.managementShare,
      })),
      paye: res.paye,
      rejectedDeductions: res.rejectedDeductions,
    }),
  };
}

function summarize(list: EngineResult[]) {
  const s = (f: (r: EngineResult) => number) => totalOf(list.map(f));
  return {
    employeeCount: list.length,
    totalGross: s((r) => r.totalEarnings),
    totalNet: s((r) => r.netPay),
    totalPaye: s((r) => r.paye.paye),
    totalEmployeePension: s((r) => r.employeePension),
    totalEmployerPension: s((r) => r.employerPension),
    totalDeductions: s((r) => r.otherDeductions),
    totalOvertime: s((r) => r.overtimeAmount),
    totalArrears: s((r) => r.arrearsAmount),
    totalClientBilling: s((r) => r.clientBilling),
    totalManagementShare: s((r) => r.managementShare),
    totalEmployerCost: s((r) => r.employerCost),
    totalItf: s((r) => r.itfAmount),
    totalNsitf: s((r) => r.nsitfAmount),
    totalNhfMedical: s((r) => r.nhfMedicalAmount),
    totalInsurance: s((r) => r.insuranceAmount),
    totalUniformKits: s((r) => r.uniformKitsAmount),
    totalRecruitmentTraining: s((r) => r.recruitmentTrainingAmount),
    totalLeaveReliever: s((r) => r.leaveRelieverAmount),
    totalOutsourcingLeaveAllowance: s((r) => r.outsourcingLeaveAllowanceAmount),
    totalEmployerAddOns: s((r) => r.totalEmployerAddOns),
  };
}

// ───────────────────────────── Validation ─────────────────────────────

async function validate(
  ctx: Ctx,
  period: { id: string; name: string; year: number; month: number; startDate: Date; endDate: Date },
  a: Assembled,
  rows: Array<{ emp: Assembled["employees"][number]; res: EngineResult }>,
): Promise<Issue[]> {
  const issues: Issue[] = [];
  const add = (
    employeeId: string | null,
    category: string,
    severity: Issue["severity"],
    code: string,
    message: string,
  ) => issues.push({ employeeId, category, severity, code, message });
  const addPerson = (employeeId: string | null, i: PersonIssue | null) => {
    if (i) add(employeeId, i.category, i.severity, i.code, i.message);
  };
  const inPeriod = (x?: Date | null) => Boolean(x && x >= period.startDate && x <= period.endDate);
  const paidIds = new Set(rows.map((r) => r.emp.id));
  // personal pay rates that end in this period or the next and are not taken over: the same question and the same wording as the People check (docs/plans/csv-import-pay-rate-expiry.md, section 4.4)
  const rateEndings = await payRatesEndingFor(ctx.orgId, period);

  for (const emp of a.employees) {
    const tag = `${emp.employeeNumber} ${fullName(emp)}`;
    // POPULATION — joiners, leavers, assignment changes, no deployment
    if (inPeriod(emp.employmentDate))
      add(
        emp.id,
        "POPULATION",
        "INFO",
        "NEW_EMPLOYEE",
        `New employee: ${tag} joined on ${iso(emp.employmentDate)}.`,
      );
    if (EXITED.includes(emp.status)) {
      if (emp.exitDate && emp.exitDate < period.startDate && paidIds.has(emp.id))
        add(
          emp.id,
          "POPULATION",
          "CRITICAL",
          "PAYING_EXITED",
          `${tag} exited on ${iso(emp.exitDate)} but has earnings in ${period.name}.`,
        );
      else if (inPeriod(emp.exitDate))
        add(
          emp.id,
          "POPULATION",
          "WARNING",
          "LEAVER",
          `Leaver: ${tag} exited on ${iso(emp.exitDate)} — confirm final pay.`,
        );
      const after = emp.exitDate
        ? a.work.filter((w) => w.employeeId === emp.id && w.date > emp.exitDate!)
        : [];
      addPerson(emp.id, workAfterExitIssue({ tag }, emp.exitDate ? iso(emp.exitDate) : null, after.length));
    }
    if (a.movements.some((m) => m.employeeId === emp.id))
      add(
        emp.id,
        "POPULATION",
        "INFO",
        "ASSIGNMENT_CHANGED",
        `Assignment changed during ${period.name}: ${tag}.`,
      );
    const active = emp.deployments.some((x) => x.status === "ACTIVE");
    addPerson(emp.id, noDeploymentIssue({ tag, status: emp.status }, active, Boolean(a.book.employeePayRate(emp.id, period.endDate))));
    const rateEndsOn = rateEndings.get(emp.id);
    if (rateEndsOn && !EXITED.includes(emp.status)) addPerson(emp.id, payRateEndingIssue({ tag }, iso(rateEndsOn)));
    if (emp.status === "SUSPENDED" && paidIds.has(emp.id))
      add(
        emp.id,
        "POPULATION",
        "WARNING",
        "SUSPENDED_PAID",
        `${tag} is suspended but has paid days in ${period.name}.`,
      );
  }

  for (const { emp, res } of rows) {
    const tag = `${emp.employeeNumber} ${fullName(emp)}`;
    // SALARY
    if (res.unratedDays.length) {
      const sample = res.unratedDays[0];
      add(
        emp.id,
        "SALARY",
        "CRITICAL",
        "NO_RATE",
        `${tag}: no agreed rate / salary structure for ${sample.clientName} — ${sample.beatName} on ${res.unratedDays.length} paid day(s). Those days were not paid.`,
      );
    }
    if (res.hasOverride)
      add(emp.id, "SALARY", "INFO", "SALARY_OVERRIDE", `Employee Salary Override applied for ${tag}.`);
    if (res.segments.length > 1)
      add(
        emp.id,
        "LOCATION",
        "INFO",
        "MULTI_LOCATION",
        `${tag} worked at ${res.locations.length} location range(s) across ${new Set(res.segments.map((s) => s.beatId)).size} beat(s).`,
      );
    // BANK (the same check the People check runs before calculating)
    addPerson(emp.id, bankIssue({ tag, bankName: emp.bankName, accountNumber: emp.accountNumber, accountName: emp.accountName }));
    // PENSION / PAYE
    if (res.employeePension > 0 && (!emp.pensionPin || !emp.pfa))
      add(
        emp.id,
        "PENSION",
        "WARNING",
        "PENSION_DETAILS",
        `${tag}: pension PIN or PFA missing — remittance cannot be allocated.`,
      );
    if (res.paye.paye > 0 && !emp.taxId)
      add(emp.id, "PAYE", "WARNING", "TAX_ID_MISSING", `${tag}: Tax ID missing for PAYE remittance.`);
    for (const cut of res.deferredDeductions)
      add(emp.id, "DEDUCTIONS", "WARNING", "DEDUCTION_DEFERRED", `${tag}: ${cut.type === "SALARY_ADVANCE" ? "salary advance recovery" : "loan repayment"} cut to ${cut.taken} of ${cut.requested} to keep take-home at ${a.rules.minTakeHomePctOfGross}% of gross; the rest ${cut.type === "SALARY_ADVANCE" ? "stays owed" : "is carried forward on the loan"} when the payroll is locked.`);
    if (res.paye.paye > 0 && !normaliseState(emp.stateOfResidence))
      add(emp.id, "PAYE", missingStateSeverity(a.rules.requirePayeState), "STATE_MISSING", `${tag}: state of residence missing — their PAYE goes on the "State not recorded" line of the remittance, not to a state${a.rules.requirePayeState ? "; the payroll rule requires a state, so set it and recalculate or have Finance override with a reason" : ""}.`);
    // DEDUCTIONS
    if (res.netPay < 0)
      add(
        emp.id,
        "DEDUCTIONS",
        "CRITICAL",
        "NEGATIVE_NET",
        `${tag}: deductions exceed earnings (net ${res.netPay}).`,
      );
    if (
      res.totalEarnings > 0 &&
      (res.otherDeductions / res.totalEarnings) * 100 > a.rules.maxDeductionPctOfGross
    )
      add(
        emp.id,
        "DEDUCTIONS",
        "WARNING",
        "DEDUCTION_LIMIT",
        `${tag}: other deductions exceed ${a.rules.maxDeductionPctOfGross}% of earnings.`,
      );
    for (const r of res.rejectedDeductions)
      add(emp.id, "DEDUCTIONS", "WARNING", "DEDUCTION_REJECTED", `${tag}: ${r.reason}`);
    // ATTENDANCE
    if (res.suspensionDays)
      add(
        emp.id,
        "ATTENDANCE",
        "INFO",
        "SUSPENSION_DAYS",
        `${tag}: ${res.suspensionDays} suspension day(s) unpaid.`,
      );
  }

  // LOCATION — wrong mapping controls (client & location mismatch)
  const deps = await db.deployment.findMany({
    where: {
      organizationId: ctx.orgId,
      startDate: { lte: period.endDate },
      OR: [{ endDate: null }, { endDate: { gte: period.startDate } }],
      replacedByDeploymentId: null, // a same-day replaced record is history only (G9)
    },
    include: { client: true, beat: true },
  });
  for (const w of a.work.filter((x) => x.locationMismatch && !x.mismatchResolved)) {
    const emp = a.employees.find((e) => e.id === w.employeeId);
    const dep = deps
      .filter(
        (x) => x.employeeId === w.employeeId && x.startDate <= w.date && (!x.endDate || x.endDate >= w.date),
      )
      .sort((p, q) => q.startDate.getTime() - p.startDate.getTime())[0];
    const tag = `${emp?.employeeNumber ?? ""} on ${iso(w.date)}`;
    if (dep && dep.clientId !== w.clientId)
      add(
        w.employeeId,
        "LOCATION",
        "CRITICAL",
        "CLIENT_MISMATCH",
        `RED ALERT — ${CLIENT_MISMATCH} ${tag}: assigned client ${dep.client.name}, work register client ${w.client.name}.`,
      );
    else
      add(
        w.employeeId,
        "LOCATION",
        "CRITICAL",
        "LOCATION_MISMATCH",
        `${LOCATION_MISMATCH} ${tag}: recorded at ${w.beat.name}${dep ? `, assigned to ${dep.beat.name}` : ", no assignment"}.`,
      );
  }

  // OVERTIME — pending schedules & overtime at a beat the employee did not work that day
  const pendingOt = await db.overtime.count({
    where: { organizationId: ctx.orgId, periodId: period.id, status: "PENDING" },
  });
  addPerson(null, pendingOvertimeIssue(pendingOt));
  for (const o of a.overtime) {
    const worked = a.work.find((w) => w.employeeId === o.employeeId && w.date.getTime() === o.date.getTime());
    if (!worked || worked.beatId !== o.beatId)
      add(
        o.employeeId,
        "OVERTIME",
        "WARNING",
        "OVERTIME_LOCATION",
        `Overtime on ${iso(o.date)} is at a beat with no matching work register entry.`,
      );
  }
  // ARREARS / DEDUCTIONS pending
  const [pendingArr, pendingDed] = await Promise.all([
    db.arrears.count({ where: { organizationId: ctx.orgId, status: "PENDING" } }),
    db.deduction.count({ where: { organizationId: ctx.orgId, periodId: period.id, status: "PENDING" } }),
  ]);
  addPerson(null, pendingArrearsIssue(pendingArr));
  addPerson(null, pendingDeductionsIssue(pendingDed));

  // BANK DETAILS CHANGED RECENTLY — a changed account is where payroll fraud hides, so ask for a second look
  const changedBank = await recentBankChanges(ctx.orgId, [...paidIds]);
  const seenBank = new Set<string>();
  for (const c of changedBank) {
    if (seenBank.has(c.employeeId)) continue;
    seenBank.add(c.employeeId);
    addPerson(c.employeeId, bankRecentlyChangedIssue(c.appliedAt!, c.requestedBy, c.decidedBy));
  }

  // DUPLICATES — flag for review, never delete
  const dups = await findDuplicates(ctx, [...paidIds]);
  for (const f of dups) {
    addPerson(f.employees[0].id, duplicateIssue(f.type, f.value, f.employees.map((e) => e.employeeNumber)));
  }
  // VARIANCE — against the previous payroll; each finding needs a written explanation before the payroll is submitted
  issues.push(
    ...(await varianceIssues(
      ctx.orgId,
      period,
      rows.map((r) => ({ id: r.emp.id, label: `${r.emp.employeeNumber} ${fullName(r.emp)}`, gross: r.res.totalEarnings, net: r.res.netPay })),
      a.employees,
    )),
  );
  return issues;
}

// ───────────────────────────── Approval workflow ─────────────────────────────

async function getRun(ctx: Ctx, runId: string) {
  const run = await db.payrollRun.findFirst({
    where: { id: runId, organizationId: ctx.orgId },
    include: { period: true },
  });
  if (!run) throw new BusinessError("Payroll run not found.");
  return run;
}

export async function openCriticalCount(runId: string) {
  return db.payrollValidationIssue.count({
    where: { runId, severity: "CRITICAL", resolved: false, overridden: false },
  });
}

/**
 * Review (payroll governance step 1): someone other than whoever prepared a calculated payroll checks it before it goes to approval.
 * Needs the review permission (Payroll Administrator or Finance; administrators do not get it by being administrators). Whoever calculated
 * or recalculated the figures is a preparer and cannot review them. Whether a company must review is its own setting; review is optional otherwise.
 */
export async function reviewRun(ctx: Ctx, runId: string, opts: { comments?: string } = {}) {
  assertCan(ctx, "payroll.review");
  assertReviewNote("PASSED", opts.comments);
  const run = await getRun(ctx, runId);
  if (run.status !== "CALCULATED") throw new BusinessError("Only a calculated payroll can be reviewed.");
  // The preparer may review their own payroll only in a small company (two or fewer active payroll-control users) and only if they are one of those users. The payroll is then
  // marked self-reviewed, and someone else must approve it (approveRun). In any larger company someone else has to review it.
  const preparer = run.preparedByUserIds.includes(ctx.userId);
  if (preparer && !(await mayReviewOwnPayroll(ctx.orgId, ctx.userId))) throw new BusinessError("You prepared this payroll, so someone else has to review it.");
  // The same things that would stop it being submitted stop it being reviewed: a Reviewed payroll is ready to submit, and explanations and the
  // reconciliation sign-off can only be written while it is Calculated, so they have to be done before the review, not after.
  const blockers = await submissionBlockers(ctx.orgId, run);
  if (blockers.length) throw new BusinessError(`This payroll can't be reviewed yet. ${blockers.join(" ")}`);
  await db.$transaction(async (tx) => {
    await tx.payrollRun.update({
      where: { id: runId },
      data: { status: "REVIEWED", reviewedBy: ctx.name, reviewedByUserId: ctx.userId, reviewedAt: new Date(), selfReviewed: preparer },
    });
    await recordRunStatus(tx, ctx, { runId, from: run.status, to: "REVIEWED" });
    // the documented review (P4): written in the same step, so a reviewed payroll always has its record
    const record = await writeReviewRecord(tx, ctx, { runId, outcome: "PASSED", comments: opts.comments, selfReview: preparer });
    await logAudit(ctx, { action: "PAYROLL_REVIEWED", entity: "PayrollRun", entityId: runId, newValue: { selfReviewed: preparer, recordId: record.id } }, tx);
  });
}

/** Takes a Reviewed payroll back to Calculated, with a reason, so it can be corrected or reviewed afresh. Anyone who holds the review permission may. */
export async function withdrawReview(ctx: Ctx, runId: string, reason: string) {
  assertCan(ctx, "payroll.review");
  const why = reason.trim();
  if (!why) throw new BusinessError("Give the reason for withdrawing the review.");
  const run = await getRun(ctx, runId);
  if (run.status !== "REVIEWED") throw new BusinessError("Only a reviewed payroll that has not been submitted can have its review withdrawn.");
  await db.$transaction(async (tx) => {
    await tx.payrollRun.update({
      where: { id: runId },
      data: { status: "CALCULATED", reviewedBy: null, reviewedByUserId: null, reviewedAt: null, selfReviewed: false },
    });
    await recordRunStatus(tx, ctx, { runId, from: run.status, to: "CALCULATED", reason: why });
    await writeReviewRecord(tx, ctx, { runId, outcome: "RETURNED", comments: why, selfReview: run.selfReviewed });
    await logAudit(ctx, { action: "PAYROLL_REVIEW_WITHDRAWN", entity: "PayrollRun", entityId: runId, reason: why }, tx);
  });
}

export async function submitForApproval(ctx: Ctx, runId: string) {
  assertCan(ctx, "payroll.run");
  const run = await getRun(ctx, runId);
  if (run.status !== "CALCULATED" && run.status !== "REVIEWED")
    throw new BusinessError("Only a calculated payroll can be submitted for approval.");
  // The sole-operator exception stands in for the review nobody else can do: the owner, the company's one payroll user, with a live exception for this payroll's current figures.
  if (run.status === "CALCULATED" && (await payrollReviewRequired(ctx.orgId)) && !(await selfApprovalAuthority(ctx, run)))
    throw new BusinessError("This company requires a payroll to be reviewed by someone else before it is submitted for approval.");
  await enforceVerifiedRules(ctx, run.period.endDate, "submit");
  await enforcePolicyGate(ctx, "submit", await policyUseOfRun(runId)); // legal governance, piece G2: only a payroll that uses hourly pay or a recovery; no override
  const blockers = await submissionBlockers(ctx.orgId, run);
  if (blockers.length) throw new BusinessError(`This payroll can't be submitted yet. ${blockers.join(" ")}`);
  await enforceAttendanceApproved(ctx.orgId, run.period).catch((e) => {
    if (e instanceof BusinessError) throw new BusinessError(`This payroll can't be submitted yet. ${e.message}`);
    throw e;
  }); // attendance approval (audit gap G1): a hard stop, no override; only when the company has switched approval on
  await db.$transaction(async (tx) => {
    await tx.payrollRun.update({
      where: { id: runId },
      data: { status: "PENDING_APPROVAL", submittedBy: ctx.name, submittedByUserId: ctx.userId, submittedAt: new Date() },
    });
    if (run.type === "REGULAR") await tx.payrollPeriod.update({ where: { id: run.periodId }, data: { status: "PENDING_APPROVAL" } });
    await recordRunStatus(tx, ctx, { runId, from: run.status, to: "PENDING_APPROVAL" });
    await logAudit(ctx, { action: "PAYROLL_SUBMITTED", entity: "PayrollRun", entityId: runId }, tx);
  });
}

/** The fewest characters a written examination of the payroll evidence may have: a few words are not an examination. */
export const MIN_EXAMINATION_LENGTH = 20;

/**
 * Finance approval. Blocked while any CRITICAL issue is neither resolved nor overridden.
 *
 * Separation of duties (the founder's decisions of 2026-12-11): the preparer and the submitter cannot approve; where payroll controls are on, the person who REVIEWED the payroll
 * cannot approve it either. In a company with exactly two payroll people the small-company route applies: the preparer reviews their own payroll (self-certifies) and the second
 * person examines the payroll evidence and approves. That is a COMPENSATING CONTROL, not independent review, so the approver must record what they examined, and the approval is
 * recorded as such.
 */
export async function approveRun(ctx: Ctx, runId: string, opts: { examination?: string } = {}) {
  assertCan(ctx, "payroll.approve");
  const run = await getRun(ctx, runId);
  if (run.status !== "PENDING_APPROVAL")
    throw new BusinessError("Payroll must be submitted for approval first.");
  const bound = run.preparedByUserIds.includes(ctx.userId) || run.submittedByUserId === ctx.userId;
  // a payroll its preparer reviewed themselves (small companies only) is approved by someone else, even if the list of preparers no longer names them
  const selfReviewer = run.selfReviewed && run.reviewedByUserId === ctx.userId;
  // The ONE way through: the sole-operator exception (the owner, the company's only payroll user, with a live exception for this payroll's current figures, checked again now).
  const exception = bound || selfReviewer ? await selfApprovalAuthority(ctx, run) : null;
  if (!exception) {
    if (bound) throw new BusinessError("You prepared or submitted this payroll, so someone else has to approve it.");
    if (selfReviewer) throw new BusinessError("You reviewed this payroll yourself, so someone else has to approve it.");
    // an independent reviewer cannot also approve (where payroll controls are on): review and approval are two different people
    if (run.reviewedByUserId === ctx.userId && (await payrollReviewRequired(ctx.orgId))) {
      const small = (await smallCompanyFor(ctx.orgId)).eligible;
      throw new BusinessError(
        small
          ? "You reviewed this payroll, so you cannot also approve it. In a company with two payroll users, send it back and use the small-company route: the preparer reviews their own payroll and you approve it after examining the evidence."
          : "You reviewed this payroll, so someone else has to approve it.",
      );
    }
  }
  // the preparer reviewed their own payroll (small company): the approver is the compensating control and must say what they examined
  const examination = (opts.examination ?? "").trim();
  const compensating = run.selfReviewed && !exception;
  if (compensating && examination.length < MIN_EXAMINATION_LENGTH)
    throw new BusinessError(`The preparer reviewed this payroll themselves, so your approval is the compensating control. Record what you examined (the register, the variance explanations, the net pay list), at least ${MIN_EXAMINATION_LENGTH} characters, before approving.`);
  // where payroll controls are on, the payroll's current review must have its record (P4); the sole-operator exception stands in for the review, so it is not asked for there
  if (!exception && (await payrollReviewRequired(ctx.orgId))) {
    const missing = await reviewRecordProblem(run);
    if (missing) throw new BusinessError(missing);
  }
  await enforceVerifiedRules(ctx, run.period.endDate, "approve");
  await enforcePolicyGate(ctx, "approve", await policyUseOfRun(runId)); // legal governance, piece G2: only a payroll that uses hourly pay or a recovery; no override
  await enforceAttendanceApproved(ctx.orgId, run.period); // attendance approval (audit gap G1): a hard stop, no override; only when the company has switched approval on
  const critical = await openCriticalCount(runId);
  if (critical)
    throw new BusinessError(
      `Payroll cannot be approved: ${critical} critical validation error(s) must be resolved or overridden by Finance with a documented reason.`,
    );
  await db.$transaction(async (tx) => {
    await tx.payrollRun.update({
      where: { id: runId },
      data: { status: "APPROVED", approvedBy: ctx.name, approvedByUserId: ctx.userId, approvedAt: new Date(), ...(exception ? { selfApprovedException: true } : {}), ...(await approvalFingerprint(tx, ctx.orgId, runId)).data },
    });
    if (exception) await markExceptionUsed(ctx, exception.id, runId, tx);
    if (run.type === "REGULAR")
      await tx.payrollPeriod.update({
        where: { id: run.periodId },
        data: { status: "APPROVED", approvedBy: ctx.name, approvedAt: new Date() },
      });
    await logAudit(
      ctx,
      {
        action: "PAYROLL_APPROVAL",
        entity: "PayrollRun",
        entityId: runId,
        newValue: {
          period: run.period.name,
          net: num(run.totalNet),
          // how the payroll was checked before approval: never call a self-review independent
          reviewKind: exception ? "SOLE_OPERATOR_EXCEPTION" : !run.reviewedByUserId ? "NONE" : run.selfReviewed ? "COMPENSATING_CONTROL" : "INDEPENDENT",
          ...(compensating ? { compensatingControl: true, examination, note: "The preparer reviewed their own payroll; the approver examined the evidence. A compensating control, not independent review." } : {}),
        },
      },
      tx,
    );
    await recordRunStatus(tx, ctx, { runId, from: run.status, to: "APPROVED" });
  });
}

export async function returnRun(ctx: Ctx, runId: string, reason: string) {
  assertCan(ctx, "payroll.approve");
  await sendRunBack(ctx, runId, reason, "PAYROLL_RETURNED");
}

/** Takes a payroll awaiting approval, or approved but not locked, back to the preparer. Who may do it is the caller's check. */
export async function sendRunBack(ctx: Ctx, runId: string, reason: string, auditAction: string) {
  const run = await getRun(ctx, runId);
  if (!["PENDING_APPROVAL", "APPROVED"].includes(run.status))
    throw new BusinessError("Only a payroll awaiting approval (or approved, not locked) can be returned.");
  const issued = sendBackProblem(run); // payslips a person has issued cannot be recalled (the Issue step)
  if (issued) throw new BusinessError(issued);
  await db.$transaction(async (tx) => {
    await tx.payrollRun.update({
      where: { id: runId },
      data: { status: "CALCULATED", submittedBy: null, submittedByUserId: null, submittedAt: null, approvedBy: null, approvedByUserId: null, approvedAt: null, reviewedBy: null, reviewedByUserId: null, reviewedAt: null, selfReviewed: false, selfApprovedException: false, payslipsIssuedAt: null, payslipsIssuedBy: null, payslipsIssuedByUserId: null },
    });
    await withdrawExceptionsForRun(ctx, runId, "The payroll was returned for correction.", tx);
    if (run.type === "REGULAR")
      await tx.payrollPeriod.update({
        where: { id: run.periodId },
        data: { status: "OPEN", approvedBy: null, approvedAt: null },
      });
    await recordRunStatus(tx, ctx, { runId, from: run.status, to: "CALCULATED", reason });
    await logAudit(ctx, { action: auditAction, entity: "PayrollRun", entityId: runId, reason }, tx);
  });
}

/**
 * Lock: stops normal operational modification for the period. Inputs become PROCESSED and the
 * payroll heads are posted to the general ledger (see accounting.ts).
 */
export async function lockRun(ctx: Ctx, runId: string) {
  assertCan(ctx, "payroll.lock");
  const run = await getRun(ctx, runId);
  if (run.status !== "APPROVED") throw new BusinessError("Only an approved payroll can be locked.");
  await enforceVerifiedRules(ctx, run.period.endDate, "lock");
  await enforcePolicyGate(ctx, "lock", await policyUseOfRun(runId)); // legal governance, piece G2: only a payroll that uses hourly pay or a recovery; no override
  await enforceAttendanceApproved(ctx.orgId, run.period); // attendance approval (audit gap G1): no override
  await assertMatchesApproval(ctx, run, "lock"); // payroll controls P5: only what was approved is locked and paid
  if (run.type === "REGULAR" && (await db.organization.findUnique({ where: { id: ctx.orgId }, select: { clientApprovalRequired: true } }))?.clientApprovalRequired) {
    const last = await db.payrollClientApproval.findFirst({ where: { runId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
    if (!last || last.decision !== "APPROVED" || last.calculationCount !== run.calculationCount)
      throw new BusinessError("This payroll is waiting for the client's own approval of its current figures before it can be locked.");
  }
  await db.$transaction(
    async (tx) => {
      await tx.payrollRun.update({ where: { id: runId }, data: { status: "LOCKED" } });
      await recordRunStatus(tx, ctx, { runId, from: run.status, to: "LOCKED" });
      const empIds = (
        await tx.payrollRecord.findMany({ where: { runId }, select: { employeeId: true } })
      ).map((r) => r.employeeId);
      const w = {
        organizationId: ctx.orgId,
        periodId: run.periodId,
        status: "APPROVED" as const,
        employeeId: { in: empIds },
      };
      // A recovery cut by the take-home floor is recorded as what was really taken, so the loan book's balance (worked out from its instalments) still shows the
      // rest as owed and the next schedule picks it up. Done before the deductions become PROCESSED.
      const cutRecords = await tx.payrollRecord.findMany({ where: { runId }, select: { employeeId: true, employeeNumber: true, lines: true } });
      for (const rec of cutRecords)
        for (const l of rec.lines as unknown as PayrollLine[]) {
          if (l.type !== "DEDUCTION" || !l.deductionId || !(Number(l.deferred) > 0)) continue;
          const before = await tx.deduction.findFirst({ where: { id: l.deductionId, organizationId: ctx.orgId } });
          if (!before) continue;
          await tx.deduction.update({ where: { id: before.id }, data: { amount: l.amount } });
          await tx.loanInstallment.updateMany({ where: { deductionId: before.id, organizationId: ctx.orgId }, data: { amount: l.amount } });
          await logAudit(ctx, { action: "DEDUCTION_DEFERRED", entity: "Deduction", entityId: before.id, oldValue: { amount: num(before.amount) }, newValue: { amount: l.amount, deferred: l.deferred }, reason: `Take-home floor, ${rec.employeeNumber}, ${run.period.name}` }, tx);
        }
      await tx.overtime.updateMany({ where: w, data: { status: "PROCESSED" } });
      await tx.deduction.updateMany({ where: w, data: { status: "PROCESSED" } });
      await tx.otherEarning.updateMany({ where: w, data: { status: "PROCESSED" } });
      await tx.arrears.updateMany({
        where: { organizationId: ctx.orgId, processedRunId: runId },
        data: { status: "PROCESSED" },
      });
      if (run.type === "REGULAR")
        await tx.payrollPeriod.update({
          where: { id: run.periodId },
          data: { status: "LOCKED", lockedBy: ctx.name, lockedAt: new Date() },
        });
      // Payroll heads post to their general-ledger accounts in the same transaction as the lock.
      await postRunToGl(ctx, runId, "PAYROLL_LOCK", tx);
      await logAudit(
        ctx,
        {
          action: "PAYROLL_LOCK",
          entity: "PayrollRun",
          entityId: runId,
          newValue: { period: run.period.name },
        },
        tx,
      );
    },
    { timeout: 60_000 },
  );
}

export async function overrideIssue(ctx: Ctx, issueId: string, reason: string) {
  assertCan(ctx, "payroll.override");
  if (!reason || reason.trim().length < 10)
    throw new BusinessError("A documented reason (at least 10 characters) is required to override.");
  const issue = await db.payrollValidationIssue.findFirst({
    where: { id: issueId, organizationId: ctx.orgId },
    include: { run: true },
  });
  if (!issue) throw new BusinessError("Validation issue not found.");
  if (isRunFrom(issue.run.status, "APPROVED"))
    throw new BusinessError("Payroll is already approved.");
  if (issue.run.preparedByUserIds.includes(ctx.userId))
    throw new BusinessError("You prepared this payroll, so someone else has to override its validation errors.");
  await db.payrollValidationIssue.update({
    where: { id: issueId },
    data: { overridden: true, overrideReason: reason, overriddenBy: ctx.name },
  });
  await logAudit(ctx, {
    action: "VALIDATION_OVERRIDE",
    entity: "PayrollValidationIssue",
    entityId: issueId,
    oldValue: findingRef(issue),
    reason,
  });
}

// ───────────────────────────── Supplementary payroll ─────────────────────────────

/**
 * Post-lock corrections. Picks up approved arrears / other earnings / deductions / overtime that
 * were not processed in the locked run, and pays ONLY those adjustments. PAYE is marginal on top
 * of what the locked run already taxed. The locked run is never edited.
 */
export async function createSupplementaryRun(ctx: Ctx, periodId: string, description: string) {
  assertCan(ctx, "payroll.run");
  const period = await db.payrollPeriod.findFirst({ where: { id: periodId, organizationId: ctx.orgId } });
  if (!period) throw new BusinessError("Payroll period not found.");
  if (!["LOCKED", "PAID", "CLOSED"].includes(period.status))
    throw new BusinessError(
      "Supplementary payroll is only for locked periods — recalculate the open payroll instead.",
    );
  await enforceVerifiedRules(ctx, period.endDate, "supplementary");
  const base = await currentRun(ctx, periodId);
  const a = await assemble(ctx, period, { supplementary: true });
  const rows: Array<{ emp: Assembled["employees"][number]; res: EngineResult }> = [];
  const issues: Issue[] = [];
  let hourlyPaid = 0; // the hourly pay lines this payroll saves (legal governance, piece G2: a payroll that pays none is never held back by the hourly pay reviews)
  // sick days approved after the lock (H14 piece 2): paid here, never twice (the days the period's other payrolls paid are left out)
  const sickPay = await loadSickPay(db, {
    orgId: ctx.orgId,
    period,
    months: a.rules.hourlyAverageMonths,
    average: { basis: a.rules.hourlyAverageBasis, counted: new Set(a.rules.hourlyAverageCounted) },
    sickDaysPerYear: a.sickDaysPerYear,
    workingDaysPerWeek: a.leaveWorkingDaysPerWeek,
    rates: a.hourly.rates,
    structureFor: (q) => a.book.structureFor(q.contractId, q.categoryId, new Date(`${q.date}T00:00:00Z`)),
    namesOf: (beatId) => a.hourly.names.get(beatId) ?? { clientName: "", beatName: "" },
    people: new Map((await db.employee.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, categoryId: true, employeeNumber: true, firstName: true, lastName: true } })).map((x) => [x.id, { categoryId: x.categoryId, label: `${x.employeeNumber} ${x.firstName} ${x.lastName}` }])),
    alreadyPaid: await sickDaysAlreadyPaid(db, ctx.orgId, periodId),
  });
  // paid holidays not worked (H14 piece 3): never twice (the days the period's other payrolls already paid are left out)
  const holidayPay = await loadHolidayPay(db, {
    orgId: ctx.orgId,
    period,
    months: a.rules.hourlyAverageMonths,
    average: { basis: a.rules.hourlyAverageBasis, counted: new Set(a.rules.hourlyAverageCounted) },
    workingDaysPerWeek: a.leaveWorkingDaysPerWeek,
    eligibilityMonths: a.leaveEligibilityMonths,
    rates: a.hourly.rates,
    structureFor: (q) => a.book.structureFor(q.contractId, q.categoryId, new Date(`${q.date}T00:00:00Z`)),
    namesOf: (beatId) => a.hourly.names.get(beatId) ?? { clientName: "", beatName: "" },
    people: new Map((await db.employee.findMany({ where: { organizationId: ctx.orgId, id: { in: [...a.hourly.compByEmp.keys()] } }, select: { id: true, categoryId: true, employeeNumber: true, firstName: true, lastName: true, employmentDate: true, exitDate: true } })).map((x) => [x.id, { categoryId: x.categoryId, label: `${x.employeeNumber} ${x.firstName} ${x.lastName}`, employmentDate: x.employmentDate, exitDate: x.exitDate, comp: a.hourly.compByEmp.get(x.id)! }])),
    alreadyPaid: await allowanceDaysAlreadyPaid(db, ctx.orgId, periodId, "HOLIDAY_NOT_WORKED"),
  });
  // sick days already paid on a spell HR has since cancelled: reported once, as in a regular payroll
  const withdrawnSick = await loadWithdrawnSickPay(db, { orgId: ctx.orgId });
  for (const w of withdrawnSick) issues.push({ employeeId: w.employeeId, category: w.category, severity: w.severity, code: w.code, message: w.message });
  const late = a.late!; // a supplementary run always loads the late hours
  // a late shift on a holiday paid as not worked is held back while a holiday adjustment settles it: say so for the ones waiting; approved adjustments with no open payroll to take them are escalated (pieces B and D)
  for (const h of late.held.filter((x) => x.status === "PROPOSED" || x.status === "APPROVED")) {
    const who = await db.employee.findFirst({ where: { id: h.employeeId, organizationId: ctx.orgId }, select: { employeeNumber: true, firstName: true, lastName: true } });
    issues.push({ employeeId: h.employeeId, category: "ATTENDANCE", severity: "WARNING", code: "HOLIDAY_ADJUSTMENT_HELD", message: `${who ? `${who.employeeNumber} ${who.firstName} ${who.lastName}` : "A person"} worked the public holiday on ${h.date} after it was paid as a day not worked. The shift is not paid by this payroll: a holiday adjustment ${h.status === "PROPOSED" ? "is waiting for review" : "is approved and will be paid by the next open payroll"}.` });
  }
  for (const e of (await escalatedAdjustments(db, ctx.orgId)).filter((x) => x.date >= iso(period.startDate) && x.date <= iso(period.endDate))) {
    const who = await db.employee.findFirst({ where: { id: e.employeeId, organizationId: ctx.orgId }, select: { employeeNumber: true, firstName: true, lastName: true } });
    issues.push({ employeeId: e.employeeId, category: "ATTENDANCE", severity: "CRITICAL", code: "HOLIDAY_ADJUSTMENT_ESCALATED", message: `${who ? `${who.employeeNumber} ${who.firstName} ${who.lastName}` : "A person"} has an approved holiday adjustment for ${e.date} but no payroll period is open after the one that paid the day, so it cannot be paid. Open the next payroll period (or decide how it is to be paid) so it can be applied.` });
  }
  // holidays already paid as not worked: a late shift on one of those days is paid now too, so it is reported (once, in the payroll that pays the shift)
  const holidayAlreadyPaid = await holidayPaidByDate(db, ctx.orgId, periodId);
  const allEmps = await db.employee.findMany({
    where: { organizationId: ctx.orgId, status: { not: "ONBOARDING" } }, // nothing is paid to a person still onboarding, here or in a regular run
    include: { category: true, department: true, deployments: true },
  });
  const locked = base ? await db.payrollRecord.findMany({ where: { runId: base.id } }) : [];
  for (const emp of allEmps) {
    const arr = a.arrears.filter((x) => x.employeeId === emp.id);
    const oth = a.others.filter((x) => x.employeeId === emp.id);
    const ded = a.deductions.filter((x) => x.employeeId === emp.id);
    const ot = a.overtime.filter((x) => x.employeeId === emp.id);
    const latePieces = late.pieces.filter((p) => p.employeeId === emp.id);
    const lateDecreases = late.decreases.filter((d) => d.employeeId === emp.id);
    const sickHere = sickPay.get(emp.id);
    const holidayHere = holidayPay.get(emp.id);
    if (!arr.length && !oth.length && !ded.length && !ot.length && !latePieces.length && !lateDecreases.length && !sickHere && !holidayHere) continue;
    const label = `${emp.employeeNumber} ${fullName(emp)}`;
    // the hours that missed the locked payroll (H22): priced like a regular run's; what cannot be priced is not paid and is reported, and stays owed
    let he: ReturnType<typeof buildHourlyEarnings> = { sites: [], unresolved: [], totalMinutes: 0, pricedMinutes: 0 };
    if (latePieces.length) {
      try {
        he = buildHourlyEarnings(emp.id, latePieces, a.hourly.rates, {
          categoryOf: () => emp.categoryId,
          structureFor: (q) => a.book.structureFor(q.contractId, q.categoryId, new Date(`${q.date}T00:00:00Z`)),
          namesOf: (beatId) => a.hourly.names.get(beatId) ?? { clientName: "", beatName: "" },
          leaveEligibleFrom: iso(addMonths(emp.employmentDate, a.leaveEligibilityMonths)),
        });
        const leavePct = leavePctOfSite(a.book, emp.categoryId, a.rules.hourlyLeavePct);
        // a structure with no Basic component cannot give the Basic part: that leave pay is not paid and a blocking finding says so
        for (const s of leaveWithoutBasic(he.sites, leavePct, a.rules.hourlyLeaveBasis)) issues.push(leaveNoBasicFinding(emp.id, `${emp.employeeNumber} ${fullName(emp)}`, period.name, s));
        he = { ...he, sites: addLeavePay(he.sites, leavePct, a.rules.hourlyLeaveBasis) };
      } catch (e) {
        issues.push(hourlyRateConflict(emp.id, label, period.name, e instanceof Error ? e.message : ""));
      }
      for (const f of hourlyFindings({ employeeId: emp.id, label, periodName: period.name, unresolved: he.unresolved, monthlyRateWhileHourly: false })) issues.push(f);
      const paidDays = holidayAlreadyPaid.get(emp.id);
      const bothDays = paidDays ? [...new Set(he.sites.flatMap((s) => s.dates))].filter((x) => paidDays.has(x)).map((date) => ({ date, amount: paidDays.get(date)! })) : [];
      if (bothDays.length) issues.push(holidayPaidAndWorkedFinding({ employeeId: emp.id, label, periodName: period.name, days: bothDays }));
    }
    for (const d of lateDecreases)
      issues.push(
        hourlyDecreaseFinding({
          employeeId: emp.id,
          label,
          periodName: period.name,
          siteName: a.hourly.names.get(d.beatId)?.beatName ?? "that site",
          decrease: d,
          amount: valueOfMinutes(a.hourly.rates, { employeeId: emp.id, contractId: d.contractId, categoryId: emp.categoryId, date: new Date(`${d.date}T00:00:00Z`), dayClass: d.dayClass }, d.minutes),
        }),
      );
    if (sickHere) {
      he = { ...he, sites: mergeAllowanceSites(he.sites, sickHere.sites) };
      issues.push(...sickHere.findings);
    }
    if (holidayHere) {
      he = { ...he, sites: mergeAllowanceSites(he.sites, holidayHere.sites) };
      issues.push(...holidayHere.findings);
    }
    // nothing to pay (the late hours could not be priced, or were an overpayment): the findings are all there is
    if (!arr.length && !oth.length && !ded.length && !ot.length && !he.sites.length) continue;
    const prev = locked.find((r) => r.employeeId === emp.id);
    const basic = prev
      ? num((prev.lines as Array<{ code: string; amount: number }>).find((l) => l.code === "BASIC")?.amount)
      : 0;
    const res = calculateEmployeePayroll({
      basisDays: a.basisDays,
      days: [],
      resolveRate: () => null,
      ...(he.sites.length ? { hourly: he.sites, businessLineFor: (contractId: string | null) => a.book.businessLineOf(contractId), employerCostRule: a.employerCosts, overrides: overridesFor(a, emp.id), nhfEmployeeRatePct: emp.nhfContributes ? a.rules.nhfEmployeeRatePct : 0 } : {}),
      overtime: ot.map((o) => ({
        id: o.id,
        beatId: o.beatId,
        clientId: o.clientId,
        contractId: o.contractId,
        hours: num(o.hours),
        amount: num(o.amount),
      })),
      arrears: arr.map((x) => ({
        id: x.id,
        grossImpact: num(x.grossImpact),
        pensionableImpact: num(x.pensionableImpact),
      })),
      otherEarnings: oth.map((x) => ({ id: x.id, name: x.name, amount: num(x.amount), taxable: x.taxable })),
      deductions: ded.map((x) => ({
        id: x.id,
        type: x.deductionType,
        amount: num(x.amount),
        authorityReference: x.authorityReference,
        reason: x.reason,
      })),
      pension: {
        employeeRate: a.pension.employeeRate,
        employerRate: a.pension.employerRate,
        version: a.pension.version,
      },
      taxRule: a.tax.def,
      annualRent: emp.annualRent ? num(emp.annualRent) : 0,
      adjustmentsOnly: true,
      payeBase: prev
        ? {
            regularTaxable:
              num(prev.taxableIncome) -
              num(prev.overtimeAmount) -
              num(prev.arrearsAmount) -
              num(prev.otherEarnings),
            employeePension: num(prev.employeePension),
            basic,
          }
        : { regularTaxable: 0, employeePension: 0, basic: 0 },
    });
    rows.push({ emp, res });
  }
  if (!rows.length && !issues.length && !late.settled.length)
    throw new BusinessError("There are no approved, unprocessed adjustments for this period.");
  const totals = summarize(rows.map((r) => r.res));
  return db.$transaction(async (tx) => {
    const last = await tx.payrollRun.findFirst({ where: { periodId }, orderBy: { runNumber: "desc" } });
    const run = await tx.payrollRun.create({
      data: {
        organizationId: ctx.orgId,
        periodId,
        runNumber: (last?.runNumber ?? 0) + 1,
        type: "SUPPLEMENTARY",
        status: "CALCULATED",
        description,
        taxRuleVersion: `${a.tax.def.code}@${a.tax.def.version}`,
        pensionRuleVersion: a.pension.version,
        ...totals,
        calculatedBy: ctx.name,
        calculatedAt: new Date(),
        calculationCount: 1,
        preparedByUserIds: [ctx.userId],
      },
    });
    await recordRunStatus(tx, ctx, { runId: run.id, from: null, to: "CALCULATED" });
    if (withdrawnSick.length) await tx.sickSpell.updateMany({ where: { id: { in: withdrawnSick.map((w) => w.spellId) }, organizationId: ctx.orgId }, data: { overpaymentRunId: run.id } });
    for (const { emp, res } of rows) {
      const id = randomUUID();
      await tx.payrollRecord.create({
        data: recordRow(ctx.orgId, run.id, id, emp, res, `${a.tax.def.code}@${a.tax.def.version}`),
      });
      for (const al of res.allocations)
        await tx.payrollAllocation.create({
          data: {
            organizationId: ctx.orgId,
            runId: run.id,
            recordId: id,
            employeeId: emp.id,
            clientId: al.clientId,
            contractId: al.contractId,
            beatId: al.beatId,
            days: al.days,
            grossAmount: al.grossAmount,
            overtimeAmount: al.overtimeAmount,
            employerPension: al.employerPension,
            clientBilling: al.clientBilling,
            managementShare: al.managementShare,
            netAmount: al.netAmount,
          },
        });
      // the hours paid here: their pay lines, and the marks that make sure they are never paid twice; the pieces of a shift that a correction replaced are marked as credited once their pay has been set against what is owed
      const hr = hourlyRowsFor(ctx.orgId, run.id, id, emp.id, res, a.hourly.names);
      hourlyPaid += hr.lines.length + hr.allowances.length;
      if (hr.lines.length) await tx.hourlyPayLine.createMany({ data: hr.lines });
      if (hr.allowances.length) await tx.hourlyAllowanceLine.createMany({ data: hr.allowances });
      const priced = new Set(hr.pieces.map((p) => p.segmentId));
      const credits = late.pieces.filter((p) => p.employeeId === emp.id && (p.segmentIds ?? []).every((s) => priced.has(s))).flatMap((p) => p.creditSegmentIds);
      const marks: Prisma.HourlyPayPieceCreateManyInput[] = [...hr.pieces, ...credits.map((segmentId) => ({ organizationId: ctx.orgId, runId: run.id, recordId: id, employeeId: emp.id, segmentId, kind: "CREDITED" as const }))];
      if (marks.length) await tx.hourlyPayPiece.createMany({ data: marks });
      const arrIds = a.arrears.filter((x) => x.employeeId === emp.id).map((x) => x.id);
      if (arrIds.length)
        await tx.arrears.updateMany({
          where: { id: { in: arrIds } },
          data: { processedRunId: run.id, processedPeriodId: periodId },
        });
    }
    // groups that need no pay (they net to nothing, or to an overpayment that was flagged above): settled now, with no record to put them on, so they are never flagged or paid again
    const settledMarks: Prisma.HourlyPayPieceCreateManyInput[] = late.settled.flatMap((g) => [
      ...g.segmentIds.map((segmentId) => ({ organizationId: ctx.orgId, runId: run.id, recordId: null, employeeId: g.employeeId, segmentId, kind: "PAID" as const })),
      ...g.creditSegmentIds.map((segmentId) => ({ organizationId: ctx.orgId, runId: run.id, recordId: null, employeeId: g.employeeId, segmentId, kind: "CREDITED" as const })),
    ]);
    if (settledMarks.length) await tx.hourlyPayPiece.createMany({ data: settledMarks });
    // a supplementary payroll for a name or a salary left out of a closed month pays no hourly pay and is never held back; one that pays hourly hours says so when that policy's review is not recorded as approved (legal governance, piece G2)
    issues.push(...(await payrollPolicyFindings(ctx.orgId, { hourlyInUse: hourlyPaid > 0, recoveryInUse: false }, tx)).map((f) => ({ employeeId: null, category: f.category, severity: f.severity, code: f.code, message: f.message, policyRef: f.policyRef, recommendedAction: f.recommendedAction })));
    if (issues.length)
      await tx.payrollValidationIssue.createMany({
        data: issues.map((i) => ({ organizationId: ctx.orgId, runId: run.id, employeeId: i.employeeId, category: i.category, severity: i.severity, code: i.code, message: i.message, requiresExplanation: Boolean(i.requiresExplanation), ...(i.policyRef ? { policyRef: i.policyRef, recommendedAction: i.recommendedAction ?? null, followUp: "OPEN" as const } : {}) })),
      });
    await logAudit(
      ctx,
      {
        action: "SUPPLEMENTARY_PAYROLL_CREATE",
        entity: "PayrollRun",
        entityId: run.id,
        newValue: { period: period.name, employees: rows.length, net: totals.totalNet },
        reason: description,
      },
      tx,
    );
    return run;
  });
}

// ───────────────────────────── Queries ─────────────────────────────

export async function getRunDetail(ctx: Ctx, runId: string) {
  return db.payrollRun.findFirst({
    where: { id: runId, organizationId: ctx.orgId },
    include: {
      period: true,
      issues: { include: { employee: true }, orderBy: [{ severity: "asc" }, { category: "asc" }] },
    },
  });
}

export async function listRecords(ctx: Ctx, runId: string, q?: string) {
  return db.payrollRecord.findMany({
    where: {
      organizationId: ctx.orgId,
      runId,
      ...(q
        ? {
            OR: [
              { employeeNumber: { contains: q, mode: "insensitive" } },
              { employeeName: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: { employeeNumber: "asc" },
  });
}

export async function listRuns(ctx: Ctx) {
  return db.payrollRun.findMany({
    where: { organizationId: ctx.orgId },
    include: { period: true },
    orderBy: [{ period: { year: "desc" } }, { period: { month: "desc" } }, { runNumber: "desc" }],
  });
}

/** Payslip — employees may only view their own. */
export async function getPayslip(ctx: Ctx, recordId: string) {
  const rec = await db.payrollRecord.findFirst({
    where: {
      id: recordId,
      organizationId: ctx.orgId,
      ...(ctx.role === "EMPLOYEE" ? { employeeId: ctx.employeeId ?? "__none__" } : {}),
    },
    include: {
      run: { include: { period: true } },
      employee: { include: { category: true, department: true } },
      allocations: { include: { client: true, beat: true } },
    },
  });
  if (!rec) return null;
  // the hours worked and the pay for them, for a person paid by the hour (none for a person paid monthly)
  return { ...rec, hourly: await loadPayslipHourly(db, ctx.orgId, rec.id), hourlyAllowances: await loadPayslipAllowances(db, ctx.orgId, rec.id) };
}

export async function employeePayslips(ctx: Ctx, employeeId: string) {
  if (ctx.role === "EMPLOYEE" && ctx.employeeId !== employeeId) return [];
  return db.payrollRecord.findMany({
    where: { organizationId: ctx.orgId, employeeId, run: { status: { in: runStatusesFrom("APPROVED") }, payslipsIssuedAt: { not: null } } }, // approved AND issued (src/lib/payroll/issue.ts)
    include: { run: { include: { period: true } } },
    orderBy: { createdAt: "desc" },
  });
}
