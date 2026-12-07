/**
 * HR analytics, PIECE A5 (the founder's choices of 2026-12-03): productivity. Post coverage, shift fulfilment (not available yet), attendance, absenteeism, overtime hours, revenue per employee and revenue per
 * deployed operative, for a month, with the previous month, six months of trend and the target in force. Read-only; needs `analytics.view`. Nothing here is written, so there is no migration.
 *
 * It reads only what the system already records and invents nothing: a figure built on missing data is returned as null with the reason, never as a zero. The rules are in `lib/productivity-metrics.ts`
 * (and the headcount, revenue and month rules shared with the executive dashboard in `lib/hr-metrics.ts`). Everything in the report is a count, a number of hours or a total: no person, site name or
 * client appears. The one figure that touches sickness (absent days inside an approved sick spell) is worked out in the sickness service, shown only to people who may see sickness records, and logged.
 */
import { Prisma } from "@prisma/client";
import type { Ctx } from "@/lib/auth/context";
import { addDays, d, iso } from "@/lib/dates";
import {
  compareValues,
  defaultMonth,
  headcountOn,
  issuedRevenue,
  monthBounds,
  monthsEndingAt,
  onRegister,
  parseMonth,
  previousMonth,
  REVENUE_STATUSES,
  type DataQualityNote,
  type MetricContract,
  type MetricEmployee,
} from "@/lib/hr-metrics";
import { koboToNumber, type Kobo } from "@/lib/money-exact";
import { naira } from "@/lib/money";
import {
  absenteeismRate,
  attendanceRate,
  overtimeSummary,
  postCoverage,
  PRODUCTIVITY_REGISTRY,
  registerTotals,
  revenuePerHead,
  type CoverageDay,
  type ProductivityCard,
  type ProductivityMetricId,
} from "@/lib/productivity-metrics";
import { currentTarget, targetStatus } from "@/lib/recruitment-metrics";
import { assertCan, BusinessError, db } from "./_base";
import { todayUtc } from "./hr-policy";
import { absentDaysInApprovedSpells } from "./sick-leave";

const TREND_MONTHS = 6;
/** One site on one day, with the register rows of that day counted by status (what the database hands back, in one row, so that six months of a large company is about half the rows it would be per status). */
type SiteDayCounts = { beatId: string; date: Date; present: number; late: number; absent: number; leave: number };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const monthOf = (date: Date) => iso(date).slice(0, 7);
/** An average of two whole numbers (a half is possible), as text. */
const averageText = (a: number, b: number) => ((a + b) % 2 === 0 ? String((a + b) / 2) : `${(a + b - 1) / 2}.5`);

/**
 * `sickness: false` leaves out the one figure that reads sickness records (absent days inside an approved sick spell), for a caller that wants only the other figures (the HR initiatives, A6): nothing is read, so nothing is logged.
 * It never widens what anyone may see.
 *
 * `trendMonths` (default 6) is how many months, ending at the chosen month, are worked out. The Productivity page shows six months of trend; the scorecard, the alerts check and the card downloads use only
 * the month and the one before it, so they ask for 2 and the register is read for a third of the time (A8, the performance check at 3,000 employees). The figures themselves are the same either way.
 */
export async function productivityReport(ctx: Ctx, monthInput?: string | null, today: string = iso(todayUtc()), opts: { sickness?: boolean; trendMonths?: number } = {}) {
  assertCan(ctx, "analytics.view");
  const month = monthInput ? parseMonth(monthInput) : defaultMonth(d(today));
  if (!month) throw new BusinessError("That month isn't valid. Use the form 2026-10.");
  const months = monthsEndingAt(month, Math.max(2, Math.min(opts.trendMonths ?? TREND_MONTHS, TREND_MONTHS)));
  const prev = previousMonth(month);
  const windowFrom = d(monthBounds(months[0]).from);
  const windowTo = d(monthBounds(month).to);
  const dayBeforeWindow = addDays(windowFrom, -1);

  const [employeeRows, contractRows, registerRows, overtimeRows, pendingOvertime, deploymentRows, beatRows, invoices, everIssued, targetRows] = await Promise.all([
    db.employee.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, employmentDate: true, exitDate: true, status: true } }),
    db.employmentContract.findMany({ where: { organizationId: ctx.orgId }, select: { employeeId: true, type: true, startDate: true, endDate: true } }),
    // one row per site and day, counted by status inside the database; scoped to the caller's company like every other read here
    db.$queryRaw<SiteDayCounts[]>(Prisma.sql`
      SELECT "beatId", "date",
        (count(*) FILTER (WHERE "attendanceStatus" = 'PRESENT'))::int AS present,
        (count(*) FILTER (WHERE "attendanceStatus" = 'LATE'))::int AS late,
        (count(*) FILTER (WHERE "attendanceStatus" = 'ABSENT'))::int AS absent,
        (count(*) FILTER (WHERE "attendanceStatus" = 'LEAVE'))::int AS leave
      FROM "WorkRegister"
      WHERE "organizationId" = ${ctx.orgId} AND "date" >= ${windowFrom} AND "date" <= ${windowTo}
      GROUP BY "beatId", "date"`),
    db.overtime.findMany({ where: { organizationId: ctx.orgId, status: { in: ["APPROVED", "PROCESSED"] }, date: { gte: windowFrom, lte: windowTo } }, select: { date: true, hours: true } }),
    db.overtime.count({ where: { organizationId: ctx.orgId, status: "PENDING", date: { gte: d(monthBounds(month).from), lte: windowTo } } }),
    db.deployment.findMany({
      where: { organizationId: ctx.orgId, replacedByDeploymentId: null, startDate: { lte: windowTo }, OR: [{ endDate: null }, { endDate: { gte: dayBeforeWindow } }] },
      select: { employeeId: true, startDate: true, endDate: true },
    }),
    db.beat.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, approvedStrength: true } }),
    db.clientInvoice.findMany({ where: { organizationId: ctx.orgId, invoiceDate: { gte: windowFrom, lte: windowTo } }, select: { status: true, subtotal: true, invoiceDate: true } }),
    db.clientInvoice.count({ where: { organizationId: ctx.orgId, status: { in: [...REVENUE_STATUSES] as never } } }),
    db.metricTarget.findMany({ where: { organizationId: ctx.orgId, metricId: { in: Object.keys(PRODUCTIVITY_REGISTRY) } }, select: { metricId: true, value: true, effectiveFrom: true } }),
  ]);

  const employees: MetricEmployee[] = employeeRows.map((e) => ({ id: e.id, employmentDate: iso(e.employmentDate), exitDate: e.exitDate ? iso(e.exitDate) : null, status: String(e.status) }));
  const contracts: MetricContract[] = contractRows.map((c) => ({ employeeId: c.employeeId, type: String(c.type), startDate: iso(c.startDate), endDate: c.endDate ? iso(c.endDate) : null }));
  const strengthOf = new Map(beatRows.map((b) => [b.id, b.approvedStrength]));
  const employeeById = employees.reduce((m, e) => m.set(e.id, e), new Map<string, MetricEmployee>());
  const deployments = deploymentRows.map((x) => ({ employeeId: x.employeeId, startDate: iso(x.startDate), endDate: x.endDate ? iso(x.endDate) : null }));

  /** Employees on the register with a deployment covering the day (counted once each, however many deployments they have). */
  const deployedOn = (date: string): number => {
    const ids = new Set<string>();
    for (const x of deployments) {
      if (x.startDate <= date && (x.endDate === null || x.endDate >= date)) {
        const e = employeeById.get(x.employeeId);
        if (e && onRegister(e, date)) ids.add(x.employeeId);
      }
    }
    return ids.size;
  };

  // the register rows by month, once, instead of looking at every row again for each of the months
  const registerByMonth = new Map<string, SiteDayCounts[]>();
  for (const r of registerRows) {
    const key = monthOf(r.date);
    const list = registerByMonth.get(key);
    if (list) list.push(r);
    else registerByMonth.set(key, [r]);
  }

  const figuresFor = (m: string) => {
    const { from, to } = monthBounds(m);
    const dayBefore = iso(addDays(d(from), -1));
    const rows = registerByMonth.get(m) ?? [];
    const totals = registerTotals(
      rows.flatMap((r) => [
        { status: "PRESENT", count: r.present },
        { status: "LATE", count: r.late },
        { status: "ABSENT", count: r.absent },
        { status: "LEAVE", count: r.leave },
      ]),
    );
    // post coverage: per site and day, the operatives present or late, on days someone was marked present, late or absent there (a day with only leave, off or suspended rows is not a day of attendance)
    const coverageDays: CoverageDay[] = rows
      .filter((r) => r.present + r.late + r.absent > 0)
      .map((r) => ({ beatId: r.beatId, date: iso(r.date), present: r.present + r.late, strength: strengthOf.get(r.beatId) ?? null }));
    const coverage = postCoverage(coverageDays);
    const overtimeIn = overtimeRows.filter((o) => monthOf(o.date) === m);
    const deployedOpening = deployedOn(dayBefore);
    const deployedClosing = deployedOn(to);
    const overtime = overtimeSummary(overtimeIn.map((o) => o.hours.toString()), deployedOpening, deployedClosing);
    const openingHeads = headcountOn(employees, contracts, dayBefore).direct;
    const closingHeads = headcountOn(employees, contracts, to).direct;
    const invoicesIn = invoices.filter((i) => monthOf(i.invoiceDate) === m);
    const revenue: Kobo | null = issuedRevenue(invoicesIn);
    return {
      m,
      from,
      to,
      totals,
      coverage,
      overtime,
      deployedOpening,
      deployedClosing,
      openingHeads,
      closingHeads,
      invoicesIn,
      revenue,
      perEmployee: revenue === null ? null : revenuePerHead(revenue, openingHeads, closingHeads),
      perOperative: revenue === null ? null : revenuePerHead(revenue, deployedOpening, deployedClosing),
    };
  };
  const by = new Map(months.map((m) => [m, figuresFor(m)]));
  const cur = by.get(month)!;
  const before = by.get(prev)!;

  const history = (id: string) => targetRows.filter((t) => t.metricId === id).map((t) => ({ effectiveFrom: iso(t.effectiveFrom), value: Number(t.value.toString()) }));
  const warn = (code: string, message: string): DataQualityNote => ({ level: "WARNING", code, message });
  const info = (code: string, message: string): DataQualityNote => ({ level: "INFO", code, message });

  const build = (
    id: ProductivityMetricId,
    pick: (f: ReturnType<typeof figuresFor>) => number | null,
    notAvailable: (f: ReturnType<typeof figuresFor>) => string,
    details: ProductivityCard["details"],
    quality: DataQualityNote[],
    showDetailsWithoutValue = false,
  ): ProductivityCard => {
    const def = PRODUCTIVITY_REGISTRY[id];
    const value = pick(cur);
    const previous = pick(before);
    // overtime has no better direction, so it never has a target
    const target = def.betterWhen === "neutral" ? null : currentTarget(history(id), cur.to);
    return {
      id,
      name: def.name,
      unit: def.unit,
      value,
      previous,
      ...compareValues(value, previous, def.betterWhen),
      trend: months.map((m) => ({ month: m, value: pick(by.get(m)!) })),
      target,
      targetStatus: targetStatus(value, target, def.betterWhen),
      notAvailable: value === null ? notAvailable(cur) : null,
      details: value === null && !showDetailsWithoutValue ? [] : details,
      quality,
    };
  };

  // post coverage
  const cov = cur.coverage;
  const coverageQuality: DataQualityNote[] = [];
  if (cov.sitesLeftOut > 0) coverageQuality.push(warn("COVERAGE_NO_STRENGTH", `${plural(cov.sitesLeftOut, "site has", "sites have")} attendance in this month but no approved strength, so ${cov.sitesLeftOut === 1 ? "it is" : "they are"} left out.`));
  if (cov.siteDays > 0) coverageQuality.push(info("COVERAGE_TODAYS_STRENGTH", "Each site is measured against its approved strength as it stands today: the system keeps no history of it."));
  const postCoverageCard = build(
    "post-coverage",
    (f) => f.coverage.rate,
    (f) => (f.coverage.sitesUsed === 0 && f.coverage.sitesLeftOut > 0 ? "Not available: no site with attendance in this month has an approved strength." : "Not available: no attendance was recorded at any site in this month."),
    [
      { label: "Operatives covered", value: String(cov.covered) },
      { label: "Operatives required", value: String(cov.required) },
      { label: "Sites measured", value: String(cov.sitesUsed) },
      { label: "Sites left out (no approved strength)", value: String(cov.sitesLeftOut) },
    ],
    coverageQuality,
  );

  // shift fulfilment: not available until a strength per shift exists
  const shiftCard: ProductivityCard = {
    id: "shift-fulfilment",
    name: PRODUCTIVITY_REGISTRY["shift-fulfilment"].name,
    unit: "percent",
    value: null,
    previous: null,
    change: null,
    changePct: null,
    status: "UNKNOWN",
    trend: months.map((m) => ({ month: m, value: null })),
    target: null,
    targetStatus: "NO_TARGET",
    notAvailable: "Not available yet: a site has one approved strength, not one for each shift, so there is nothing to compare a shift's attendance with. It needs an approved strength recorded per shift.",
    details: [],
    quality: [],
  };

  // attendance and absenteeism
  const t = cur.totals;
  const noSchedule = () => "Not available: no scheduled day was recorded in the work register in this month.";
  const absentDays = t.absent;
  let sickText: string | null = null;
  if (absentDays > 0 && opts.sickness !== false) {
    const inSpells = await absentDaysInApprovedSpells(ctx, { from: cur.from, to: cur.to });
    sickText = inSpells === null ? "Not shown: it needs the right to see sickness records." : String(inSpells);
  }
  const scheduleDetails: ProductivityCard["details"] = [
    { label: "Scheduled days", value: String(t.scheduled) },
    { label: "Present", value: String(t.present) },
    { label: "Late", value: String(t.late) },
    { label: "Absent", value: String(t.absent) },
    { label: "On approved leave", value: String(t.leave) },
  ];
  const attendanceCard = build("attendance-rate", (f) => attendanceRate(f.totals), noSchedule, scheduleDetails, []);
  const absenteeismCard = build(
    "absenteeism-rate",
    (f) => absenteeismRate(f.totals),
    noSchedule,
    [...scheduleDetails, ...(sickText !== null ? [{ label: "Absent days inside an approved sick spell", value: sickText }] : [])],
    [],
  );

  // overtime
  const ot = cur.overtime;
  const overtimeQuality: DataQualityNote[] = [];
  if (pendingOvertime > 0) overtimeQuality.push(warn("OVERTIME_PENDING", `${plural(pendingOvertime, "overtime record is", "overtime records are")} still waiting for approval and ${pendingOvertime === 1 ? "is" : "are"} not counted.`));
  const overtimeCard = build(
    "overtime-hours",
    (f) => (f.overtime.records === 0 ? null : f.overtime.totalHours),
    () => "Not available: no approved or processed overtime record is dated in this month.",
    [
      { label: "Overtime records", value: String(ot.records) },
      { label: "Hours per deployed operative", value: ot.perOperative === null ? "Not available: nobody was deployed" : `${ot.perOperative} hours` },
      { label: "Average deployed operatives", value: averageText(cur.deployedOpening, cur.deployedClosing) },
    ],
    overtimeQuality,
  );

  // revenue
  const draftInvoices = cur.invoicesIn.filter((i) => ["DRAFT", "SUBMITTED"].includes(String(i.status))).length;
  const revenueQuality: DataQualityNote[] = [];
  if (draftInvoices > 0) revenueQuality.push(warn("REVENUE_DRAFTS", `${plural(draftInvoices, "invoice dated", "invoices dated")} in this month ${draftInvoices === 1 ? "is" : "are"} still a draft or waiting for approval and ${draftInvoices === 1 ? "is" : "are"} not counted.`));
  const noRevenue = () => (everIssued === 0 ? "Not available: this company has not issued an invoice in the system, so invoicing is not tracked." : "Not available: no invoice was issued with a date in this month.");
  const perEmployeeCard = build(
    "revenue-per-employee",
    (f) => (f.perEmployee === null ? null : koboToNumber(f.perEmployee)),
    (f) => (f.revenue === null ? noRevenue() : "Not available: nobody was on the register at the start or end of this month."),
    [
      { label: "Invoiced revenue", value: cur.revenue === null ? "None" : naira(koboToNumber(cur.revenue)) },
      { label: "Average direct headcount", value: averageText(cur.openingHeads, cur.closingHeads) },
    ],
    revenueQuality,
    true,
  );
  const perOperativeCard = build(
    "revenue-per-deployed-operative",
    (f) => (f.perOperative === null ? null : koboToNumber(f.perOperative)),
    (f) => (f.revenue === null ? noRevenue() : "Not available: nobody had an active deployment at the start or end of this month."),
    [
      { label: "Invoiced revenue", value: cur.revenue === null ? "None" : naira(koboToNumber(cur.revenue)) },
      { label: "Average deployed operatives", value: averageText(cur.deployedOpening, cur.deployedClosing) },
    ],
    revenueQuality,
    true,
  );

  const cards = [postCoverageCard, shiftCard, attendanceCard, absenteeismCard, overtimeCard, perEmployeeCard, perOperativeCard];
  return { month, previousMonth: prev, today, cards, quality: cards.flatMap((c) => c.quality) };
}
