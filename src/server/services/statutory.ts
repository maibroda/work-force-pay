import { z } from "zod";
import type { Ctx } from "@/lib/auth/context";
import { d, newestStartFirst } from "@/lib/dates";
import { num } from "@/lib/money";
import { toKobo } from "@/lib/money-exact";
import { overlappingVersion, validateTiming } from "@/lib/paye-dates";
import { NHF_STANDARD_RATE_PCT } from "@/lib/payroll/standard-rates";
import type { TaxRuleDef } from "@/lib/payroll/paye";
import { fillProblem, type Labelled } from "@/lib/payroll/setup-readiness";
import type { Problem } from "@/lib/problem";
import { withRef } from "@/lib/problem-catalog";
import { assertCan, BusinessError, db, type Tx } from "./_base";

/** What a person is told when the payroll date is not covered by a rule book: why, and the screen that adds one. The message itself is unchanged. */
const ruleMissing = (code: string, what: string, fixPath: string, fixLabel: string): Problem => withRef({
  code,
  title: `No ${what} covers this payroll date`,
  cause: `The company has no ${what} in force on the last day of the payroll period, so the payroll cannot work out pay.`,
  nextStep: "Add one that covers that day, or open the Payroll setup card to see exactly which dates are missing.",
  fixPath,
  fixLabel,
  retry: false,
});
import { logAudit } from "./audit";
import { assertNotBackdated, frozenPeriods } from "./rule-dates";
import { assertNotBureauManaged } from "./rule-library";

/** The tax rule version effective on a date. Stored on every payroll run and record. */
export async function taxRuleFor(tx: Tx, orgId: string, date: Date) {
  const rule = await tx.taxRule.findFirst({
    where: {
      organizationId: orgId,
      active: true,
      effectiveFrom: { lte: date },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }],
    },
    include: { bands: { orderBy: { sortOrder: "asc" } }, reliefs: true, exemptions: true },
    orderBy: newestStartFirst(),
  });
  if (!rule) throw new BusinessError("No active PAYE tax rule is configured for this payroll date.", ruleMissing("RULE_MISSING_TAX", "PAYE rule", "/settings/statutory", "Open Statutory rules"));
  const def: TaxRuleDef = {
    code: rule.code,
    version: rule.version,
    bands: rule.bands.map((b) => ({
      lowerBound: num(b.lowerBound),
      upperBound: b.upperBound === null ? null : num(b.upperBound),
      rate: num(b.rate),
    })),
    reliefs: rule.reliefs.map((r) => ({
      code: r.code,
      name: r.name,
      type: r.type,
      rate: r.rate === null ? null : num(r.rate),
      amount: r.amount === null ? null : num(r.amount),
      cap: r.cap === null ? null : num(r.cap),
      active: r.active,
    })),
    exemptions: rule.exemptions.map((x) => ({
      code: x.code,
      description: x.description,
      annualGrossCeiling: num(x.annualGrossCeiling),
      active: x.active,
    })),
  };
  return { rule, def };
}

/**
 * Copies every statutory rule version (PAYE with its bands, reliefs and exemptions; pension; payroll; employer cost) from one
 * organization to another, so a new client starts on the same verified tables as the rest. History is copied too, so past dates still calculate.
 */
export async function copyStatutoryRules(tx: Tx, fromOrgId: string, toOrgId: string, allowed?: ReadonlySet<string>) {
  const ok = (id: string) => !allowed || allowed.has(id);
  const taxRules = (await tx.taxRule.findMany({ where: { organizationId: fromOrgId }, include: { bands: true, reliefs: true, exemptions: true } })).filter((r) => ok(r.id));
  for (const r of taxRules)
    await tx.taxRule.create({
      data: {
        organizationId: toOrgId,
        code: r.code,
        name: r.name,
        version: r.version,
        legalBasis: r.legalBasis,
        effectiveFrom: r.effectiveFrom,
        effectiveTo: r.effectiveTo,
        active: r.active,
        payeDueDay: r.payeDueDay,
        annualReturnMonth: r.annualReturnMonth,
        annualReturnDay: r.annualReturnDay,
        latePenaltyPct: r.latePenaltyPct,
        bands: { create: r.bands.map((b) => ({ sortOrder: b.sortOrder, lowerBound: b.lowerBound, upperBound: b.upperBound, rate: b.rate })) },
        reliefs: { create: r.reliefs.map((x) => ({ code: x.code, name: x.name, type: x.type, rate: x.rate, amount: x.amount, cap: x.cap, active: x.active })) },
        exemptions: { create: r.exemptions.map((x) => ({ code: x.code, description: x.description, annualGrossCeiling: x.annualGrossCeiling, active: x.active })) },
      },
    });
  const pension = (await tx.pensionRule.findMany({ where: { organizationId: fromOrgId } })).filter((r) => ok(r.id));
  for (const r of pension)
    await tx.pensionRule.create({
      data: { organizationId: toOrgId, version: r.version, employeeRate: r.employeeRate, employerRate: r.employerRate, pensionableCodes: r.pensionableCodes, effectiveFrom: r.effectiveFrom, effectiveTo: r.effectiveTo },
    });
  const minimumWage = (await tx.minimumWageRule.findMany({ where: { organizationId: fromOrgId }, include: { stateAmounts: true } })).filter((r) => ok(r.id));
  for (const r of minimumWage)
    await tx.minimumWageRule.create({
      data: {
        organizationId: toOrgId, version: r.version, jurisdiction: r.jurisdiction, monthlyAmount: r.monthlyAmount, countedComponents: r.countedComponents, componentsConfirmed: r.componentsConfirmed,
        categories: r.categories, exemptionsNote: r.exemptionsNote, effectiveFrom: r.effectiveFrom, effectiveTo: r.effectiveTo, createdBy: r.createdBy, createdByUserId: r.createdByUserId,
        stateAmounts: { create: r.stateAmounts.map((s) => ({ state: s.state, monthlyAmount: s.monthlyAmount })) },
      },
    });
  const payroll = await tx.payrollRule.findMany({ where: { organizationId: fromOrgId } });
  for (const r of payroll)
    await tx.payrollRule.create({
      data: {
        organizationId: toOrgId,
        version: r.version,
        prorationBasis: r.prorationBasis,
        defaultOperativeSharePct: r.defaultOperativeSharePct,
        standardHoursPerDay: r.standardHoursPerDay,
        overtimeMultiplier: r.overtimeMultiplier,
        maxOvertimeHoursPerMonth: r.maxOvertimeHoursPerMonth,
        maxDeductionPctOfGross: r.maxDeductionPctOfGross,
        backOfficeChargePct: r.backOfficeChargePct,
        requirePayeState: r.requirePayeState,
        nhfEmployeeRatePct: r.nhfEmployeeRatePct,
        minTakeHomePctOfGross: r.minTakeHomePctOfGross,
        hourlyMinMonthlyPay: r.hourlyMinMonthlyPay,
        hourlyLeavePct: r.hourlyLeavePct,
        hourlyLeaveBasis: r.hourlyLeaveBasis,
        hourlyAverageMonths: r.hourlyAverageMonths,
        hourlyAverageBasis: r.hourlyAverageBasis,
        hourlyAverageWeekday: r.hourlyAverageWeekday,
        hourlyAverageWeekend: r.hourlyAverageWeekend,
        hourlyAverageHoliday: r.hourlyAverageHoliday,
        effectiveFrom: r.effectiveFrom,
        effectiveTo: r.effectiveTo,
      },
    });
  const employer = (await tx.employerCostRule.findMany({ where: { organizationId: fromOrgId } })).filter((r) => ok(r.id));
  for (const r of employer)
    await tx.employerCostRule.create({
      data: {
        organizationId: toOrgId,
        version: r.version,
        itfPct: r.itfPct,
        nsitfPct: r.nsitfPct,
        nhfMedicalPct: r.nhfMedicalPct,
        insurancePct: r.insurancePct,
        uniformKitsPct: r.uniformKitsPct,
        recruitmentTrainingPct: r.recruitmentTrainingPct,
        leaveRelieverPct: r.leaveRelieverPct,
        outsourcingLeaveAllowancePct: r.outsourcingLeaveAllowancePct,
        effectiveFrom: r.effectiveFrom,
        effectiveTo: r.effectiveTo,
      },
    });
  return { tax: taxRules.length, pension: pension.length, payroll: payroll.length, employerCost: employer.length };
}

export async function pensionRuleFor(tx: Tx, orgId: string, date: Date) {
  const r = await tx.pensionRule.findFirst({
    where: {
      organizationId: orgId,
      effectiveFrom: { lte: date },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }],
    },
    orderBy: newestStartFirst(),
  });
  if (!r) throw new BusinessError("No pension rule is configured for this payroll date.", ruleMissing("RULE_MISSING_PENSION", "pension rule", "/settings/statutory", "Open Statutory rules"));
  return {
    rule: r,
    employeeRate: num(r.employeeRate),
    employerRate: num(r.employerRate),
    codes: r.pensionableCodes,
    version: r.version,
  };
}

export async function payrollRuleFor(tx: Tx, orgId: string, date: Date) {
  const r = await tx.payrollRule.findFirst({
    where: {
      organizationId: orgId,
      effectiveFrom: { lte: date },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }],
    },
    orderBy: newestStartFirst(),
  });
  if (!r) throw new BusinessError("No payroll rule is configured for this payroll date.", ruleMissing("RULE_MISSING_PAYROLL", "payroll rule", "/settings/payroll-rules", "Open Payroll rules"));
  return {
    rule: r,
    prorationBasis: r.prorationBasis,
    defaultOperativeSharePct: num(r.defaultOperativeSharePct),
    standardHoursPerDay: num(r.standardHoursPerDay),
    overtimeMultiplier: num(r.overtimeMultiplier),
    maxOvertimeHoursPerMonth: num(r.maxOvertimeHoursPerMonth),
    maxDeductionPctOfGross: num(r.maxDeductionPctOfGross),
    backOfficeChargePct: num(r.backOfficeChargePct),
    requirePayeState: r.requirePayeState,
    nhfEmployeeRatePct: num(r.nhfEmployeeRatePct),
    minTakeHomePctOfGross: num(r.minTakeHomePctOfGross),
    /** The minimum monthly pay for a person paid only by the hour, in whole kobo (0 = no check). */
    hourlyMinMonthlyPayKobo: toKobo(r.hourlyMinMonthlyPay),
    /** The leave pay for a person paid by the hour, a percentage added to every hour worked (H14); 0 = none. */
    hourlyLeavePct: num(r.hourlyLeavePct),
    /** What the leave percentage is taken of: the Basic part of the pay (BASIC, the default for a new version) or all the pay (ALL_PAY, a version made before the decision). */
    hourlyLeaveBasis: r.hourlyLeaveBasis as "ALL_PAY" | "BASIC",
    /** The months of approved hours before a spell of sickness averaged to pay a sick day (H14). */
    hourlyAverageMonths: r.hourlyAverageMonths,
    /** How a paid sick day and a paid holiday not worked are valued: the average daily GROSS earnings (the default for a new version) or the first build's average hours times the weekday rate. */
    hourlyAverageBasis: r.hourlyAverageBasis as "HOURS_AT_WEEKDAY_RATE" | "GROSS_EARNINGS",
    /** The kinds of day that count towards the gross-earnings average. */
    hourlyAverageCounted: ([["WEEKDAY", r.hourlyAverageWeekday], ["WEEKEND", r.hourlyAverageWeekend], ["HOLIDAY", r.hourlyAverageHoliday]] as const).filter(([, on]) => on).map(([k]) => k),
  };
}

export async function employerCostRuleFor(tx: Tx, orgId: string, date: Date) {
  const r = await tx.employerCostRule.findFirst({
    where: {
      organizationId: orgId,
      effectiveFrom: { lte: date },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }],
    },
    orderBy: newestStartFirst(),
  });
  if (!r)
    throw new BusinessError(
      "No employer cost rule (ITF / NSITF / insurance / …) is configured for this payroll date.",
      ruleMissing("RULE_MISSING_EMPLOYER_COST", "employer cost rule", "/settings/employer-costs", "Open Employer cost rules"),
    );
  return {
    rule: r,
    itfPct: num(r.itfPct),
    nsitfPct: num(r.nsitfPct),
    nhfMedicalPct: num(r.nhfMedicalPct),
    insurancePct: num(r.insurancePct),
    uniformKitsPct: num(r.uniformKitsPct),
    recruitmentTrainingPct: num(r.recruitmentTrainingPct),
    leaveRelieverPct: num(r.leaveRelieverPct),
    outsourcingLeaveAllowancePct: num(r.outsourcingLeaveAllowancePct),
    version: r.version,
  };
}

export async function listTaxRules(ctx: Ctx) {
  return db.taxRule.findMany({
    where: { organizationId: ctx.orgId },
    include: { bands: { orderBy: { sortOrder: "asc" } }, reliefs: true, exemptions: true },
    orderBy: { effectiveFrom: "desc" },
  });
}

const blankToNull = (v: unknown) => (v === "" || v === undefined || v === null ? null : v);
const optionalNumber = z.preprocess(blankToNull, z.coerce.number().nullable());
/** The last day of a version added to fill a gap: a blank box means the ordinary new version. */
const optionalDate = z.preprocess((v) => (v === "" || v === null ? undefined : v), z.string().min(10).optional());

export const taxRuleSchema = z.object({
  code: z.string().trim().min(2),
  name: z.string().trim().min(3),
  version: z.string().trim().min(1),
  legalBasis: z.string().optional(),
  effectiveFrom: z.string().min(10),
  /** Only to FILL A GAP: the last day of a version added inside dates no version covers (see fillProblem). Blank = the ordinary new version that follows the latest one. */
  effectiveTo: optionalDate,
  /** Save the FIRST PAYE rule switched off (a draft), to be switched on only once HR and Finance have verified it (docs/plans/first-paye-setup.md). */
  draft: z.boolean().optional(),
  /** PAYE filing dates and the late penalty: rule data from the adviser's verified values; blank = not set. */
  payeDueDay: optionalNumber.optional(),
  annualReturnMonth: optionalNumber.optional(),
  annualReturnDay: optionalNumber.optional(),
  latePenaltyPct: optionalNumber.optional(),
  bands: z
    .array(
      z.object({
        lowerBound: z.coerce.number().min(0),
        upperBound: z.coerce.number().positive().nullable(),
        rate: z.coerce.number().min(0).max(100),
      }),
    )
    .min(1),
  reliefs: z.array(
    z.object({
      code: z.string().min(2),
      name: z.string().min(2),
      type: z.enum([
        "PERCENT_OF_GROSS",
        "FIXED_ANNUAL",
        "PERCENT_OF_RENT_CAPPED",
        "EMPLOYEE_PENSION",
        "NHF",
        "NHIS",
      ]),
      rate: z.coerce.number().nullable().optional(),
      amount: z.coerce.number().nullable().optional(),
      cap: z.coerce.number().nullable().optional(),
    }),
  ),
  exemptions: z.array(
    z.object({
      code: z.string().min(2),
      description: z.string().min(3),
      annualGrossCeiling: z.coerce.number().min(0),
    }),
  ),
});

/** Adds a NEW tax rule version; the previous version is end-dated, never edited. */
export async function createTaxRuleVersion(ctx: Ctx, raw: z.input<typeof taxRuleSchema>) {
  assertCan(ctx, "settings.manage");
  await assertNotBureauManaged(db, ctx.orgId, "PAYE rules");
  const v = taxRuleSchema.parse(raw);
  const timing = { dueDay: v.payeDueDay ?? null, annualReturnMonth: v.annualReturnMonth ?? null, annualReturnDay: v.annualReturnDay ?? null, latePenaltyPct: v.latePenaltyPct ?? null };
  const timingProblems = validateTiming(timing);
  if (timingProblems.length) throw new BusinessError(timingProblems.join(" "));
  const from = d(v.effectiveFrom);
  const toDate = v.effectiveTo ? d(v.effectiveTo) : null;
  if (v.draft && toDate) throw new BusinessError("A draft is only for the first PAYE rule, so it cannot have an end date.");
  return db.$transaction(async (tx) => {
    if (v.draft && (await tx.taxRule.count({ where: { organizationId: ctx.orgId, active: true } })) > 0)
      throw new BusinessError("A draft is only for the first PAYE rule, and this company already has an active PAYE rule. Add a new version in the ordinary way.");
    if (toDate) await assertFillFits(tx, ctx.orgId, (await tx.taxRule.findMany({ where: { organizationId: ctx.orgId, active: true }, select: { version: true, effectiveFrom: true, effectiveTo: true } })).map((r) => ({ label: `PAYE rule version ${r.version}`, from: r.effectiveFrom, to: r.effectiveTo })), from, toDate);
    const open = toDate ? [] : await tx.taxRule.findMany({
      where: { organizationId: ctx.orgId, effectiveTo: null, active: true },
    });
    for (const r of open) {
      if (r.effectiveFrom >= from)
        throw new BusinessError("An open tax rule already starts on or after this date.");
    }
    // The open version is ended the day before this one starts; any OTHER active version (one that is already closed) must not share a day with it.
    const closed = await tx.taxRule.findMany({ where: { organizationId: ctx.orgId, active: true, effectiveTo: { not: null } } });
    const clash = overlappingVersion(closed, from);
    if (clash)
      throw new BusinessError(`This version would be in force on the same days as version ${clash.version} (${clash.effectiveFrom.toISOString().slice(0, 10)} to ${clash.effectiveTo?.toISOString().slice(0, 10)}). Choose a start date after it ends.`);
    if (!toDate) await assertNotBackdated(tx, ctx.orgId, from, await tx.taxRule.count({ where: { organizationId: ctx.orgId, active: true } }));
    for (const r of open) {
      await tx.taxRule.update({
        where: { id: r.id },
        data: { effectiveTo: new Date(from.getTime() - 86400000) },
      });
    }
    const rule = await tx.taxRule.create({
      data: {
        organizationId: ctx.orgId,
        code: v.code,
        name: v.name,
        version: v.version,
        legalBasis: v.legalBasis,
        effectiveFrom: from,
        effectiveTo: toDate,
        active: !v.draft,
        payeDueDay: timing.dueDay,
        annualReturnMonth: timing.annualReturnMonth,
        annualReturnDay: timing.annualReturnDay,
        latePenaltyPct: timing.latePenaltyPct,
        bands: {
          create: v.bands.map((b, i) => ({
            sortOrder: i + 1,
            lowerBound: b.lowerBound,
            upperBound: b.upperBound,
            rate: b.rate,
          })),
        },
        reliefs: {
          create: v.reliefs.map((r) => ({
            code: r.code,
            name: r.name,
            type: r.type,
            rate: r.rate ?? null,
            amount: r.amount ?? null,
            cap: r.cap ?? null,
          })),
        },
        exemptions: { create: v.exemptions },
      },
    });
    await logAudit(
      ctx,
      {
        action: "TAX_CONFIGURATION_CHANGE",
        entity: "TaxRule",
        entityId: rule.id,
        oldValue: open.map((o) => ({ id: o.id, version: o.version })),
        newValue: v,
      },
      tx,
    );
    return rule;
  });
}

export async function listPensionRules(ctx: Ctx) {
  return db.pensionRule.findMany({
    where: { organizationId: ctx.orgId },
    orderBy: { effectiveFrom: "desc" },
  });
}

export const pensionRuleSchema = z.object({
  version: z.string().min(1),
  employeeRate: z.coerce.number().min(0).max(100),
  employerRate: z.coerce.number().min(0).max(100),
  pensionableCodes: z.array(z.string().min(2)).min(1),
  effectiveFrom: z.string().min(10),
  effectiveTo: optionalDate,
});

export async function createPensionRule(ctx: Ctx, raw: z.input<typeof pensionRuleSchema>) {
  assertCan(ctx, "settings.manage");
  await assertNotBureauManaged(db, ctx.orgId, "Pension rules");
  const v = pensionRuleSchema.parse(raw);
  const from = d(v.effectiveFrom);
  const toDate = v.effectiveTo ? d(v.effectiveTo) : null;
  return db.$transaction(async (tx) => {
    if (toDate) await assertFillFits(tx, ctx.orgId, (await tx.pensionRule.findMany({ where: { organizationId: ctx.orgId }, select: { version: true, effectiveFrom: true, effectiveTo: true } })).map((r) => ({ label: `pension rule version ${r.version}`, from: r.effectiveFrom, to: r.effectiveTo })), from, toDate);
    const open = toDate ? [] : await tx.pensionRule.findMany({ where: { organizationId: ctx.orgId, effectiveTo: null } });
    if (!toDate) await assertNotBackdated(tx, ctx.orgId, from, await tx.pensionRule.count({ where: { organizationId: ctx.orgId } }));
    for (const r of open) {
      if (r.effectiveFrom >= from)
        throw new BusinessError("An open pension rule already starts on or after this date.");
      await tx.pensionRule.update({
        where: { id: r.id },
        data: { effectiveTo: new Date(from.getTime() - 86400000) },
      });
    }
    const rule = await tx.pensionRule.create({
      data: {
        organizationId: ctx.orgId,
        version: v.version,
        employeeRate: v.employeeRate,
        employerRate: v.employerRate,
        pensionableCodes: v.pensionableCodes.map((c) => c.toUpperCase()),
        effectiveFrom: from,
        effectiveTo: toDate,
      },
    });
    await logAudit(
      ctx,
      {
        action: "PENSION_CONFIGURATION_CHANGE",
        entity: "PensionRule",
        entityId: rule.id,
        oldValue: open,
        newValue: rule,
      },
      tx,
    );
    return rule;
  });
}

/** A version added to fill a gap must fit entirely in uncovered dates and must not reach an approved or locked period (see fillProblem). Throws one plain sentence. */
async function assertFillFits(tx: Tx, orgId: string, existing: Labelled[], from: Date, to: Date) {
  const problem = fillProblem(existing, await frozenPeriods(tx, orgId), from, to);
  if (problem) throw new BusinessError(problem);
}

export async function listPayrollRules(ctx: Ctx) {
  return db.payrollRule.findMany({
    where: { organizationId: ctx.orgId },
    orderBy: { effectiveFrom: "desc" },
  });
}

export const payrollRuleSchema = z.object({
  version: z.string().min(1),
  prorationBasis: z.enum(["CALENDAR_DAYS", "FIXED_30"]),
  defaultOperativeSharePct: z.coerce.number().min(1).max(100),
  standardHoursPerDay: z.coerce.number().min(1).max(24),
  overtimeMultiplier: z.coerce.number().min(1).max(5),
  maxOvertimeHoursPerMonth: z.coerce.number().min(0),
  maxDeductionPctOfGross: z.coerce.number().min(0).max(100),
  backOfficeChargePct: z.coerce.number().min(0).max(100).default(15),
  /** A worker with PAYE and no state of residence blocks approval (true) or is only a warning (false, the default). */
  /** The VOLUNTARY NHF contribution rate, % of basic pay, for employees who chose it (2.5 by the founder's rule; 0 = none). */
  nhfEmployeeRatePct: z.coerce.number().min(0).max(100).default(NHF_STANDARD_RATE_PCT),
  /** The take-home floor, % of gross, for loan and salary-advance recoveries (0 = none). */
  minTakeHomePctOfGross: z.coerce.number().min(0).max(100).default(0),
  /** The minimum monthly pay for a person paid only by the hour (H13), in naira and kobo: a warning only. 0 = no check. */
  /** The leave pay for a person paid by the hour (H14): a percentage added to every hour worked, with at most two decimal places. 0 = none; no figure is built in. */
  hourlyLeavePct: z.coerce.number().min(0).max(100).refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 0.001, "Use a percentage with at most two decimal places.").default(2.5),
  /** What the leave percentage is taken of (the founder's decision): the Basic part of the pay (BASIC) or all the pay (ALL_PAY, how a version made before the decision works). */
  hourlyLeaveBasis: z.enum(["BASIC", "ALL_PAY"]).default("BASIC"),
  /** The months of approved hours before a spell of sickness that are averaged to pay a sick day or a public holiday not worked, for a person paid by the hour (H14): 1 to 24, 3 as recommended. */
  hourlyAverageMonths: z.coerce.number().int().min(1).max(24).default(3),
  /** How a paid sick day and a paid holiday not worked are valued (the founder's decision): the average daily GROSS earnings (the default for a new version) or the first build's average hours times the weekday rate. */
  hourlyAverageBasis: z.enum(["GROSS_EARNINGS", "HOURS_AT_WEEKDAY_RATE"]).default("GROSS_EARNINGS"),
  /** Which kinds of day count towards the gross-earnings average (all by default; at least one). */
  hourlyAverageWeekday: z.preprocess((v) => v === undefined || v === true || v === "true" || v === "on", z.boolean()).default(true),
  hourlyAverageWeekend: z.preprocess((v) => v === undefined || v === true || v === "true" || v === "on", z.boolean()).default(true),
  hourlyAverageHoliday: z.preprocess((v) => v === undefined || v === true || v === "true" || v === "on", z.boolean()).default(true),
  hourlyMinMonthlyPay: z.coerce.number().min(0).max(1_000_000_000).refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 0.001, "Use naira and kobo: at most two decimal places.").default(0),
  requirePayeState: z.preprocess((v) => v === true || v === "true" || v === "on", z.boolean()).default(false),
  effectiveFrom: z.string().min(10),
  effectiveTo: optionalDate,
});

export async function createPayrollRule(ctx: Ctx, raw: z.input<typeof payrollRuleSchema>) {
  assertCan(ctx, "settings.manage");
  const { effectiveTo: toRaw, ...v } = payrollRuleSchema.parse(raw);
  if (!v.hourlyAverageWeekday && !v.hourlyAverageWeekend && !v.hourlyAverageHoliday) throw new BusinessError("At least one kind of day (weekday, weekend, public holiday) must count towards the average of earnings.");
  const from = d(v.effectiveFrom);
  return db.$transaction(async (tx) => {
    if (toRaw) {
      // fill a gap: a bounded version in dates no version covers; nothing existing is changed
      const to = d(toRaw);
      const all = await tx.payrollRule.findMany({ where: { organizationId: ctx.orgId }, select: { version: true, effectiveFrom: true, effectiveTo: true } });
      await assertFillFits(tx, ctx.orgId, all.map((r) => ({ label: `payroll rule version ${r.version}`, from: r.effectiveFrom, to: r.effectiveTo })), from, to);
      const filler = await tx.payrollRule.create({ data: { organizationId: ctx.orgId, ...v, effectiveFrom: from, effectiveTo: to } });
      await logAudit(ctx, { action: "PAYROLL_RULE_CHANGE", entity: "PayrollRule", entityId: filler.id, oldValue: [], newValue: { ...filler, gapFill: true } }, tx);
      return filler;
    }
    const open = await tx.payrollRule.findMany({ where: { organizationId: ctx.orgId, effectiveTo: null } });
    await assertNotBackdated(tx, ctx.orgId, from, await tx.payrollRule.count({ where: { organizationId: ctx.orgId } }));
    for (const r of open) {
      if (r.effectiveFrom >= from)
        throw new BusinessError("An open payroll rule already starts on or after this date.");
      await tx.payrollRule.update({
        where: { id: r.id },
        data: { effectiveTo: new Date(from.getTime() - 86400000) },
      });
    }
    const rule = await tx.payrollRule.create({
      data: { organizationId: ctx.orgId, ...v, effectiveFrom: from },
    });
    await logAudit(
      ctx,
      {
        action: "PAYROLL_RULE_CHANGE",
        entity: "PayrollRule",
        entityId: rule.id,
        oldValue: open,
        newValue: rule,
      },
      tx,
    );
    return rule;
  });
}

export async function listEmployerCostRules(ctx: Ctx) {
  return db.employerCostRule.findMany({
    where: { organizationId: ctx.orgId },
    orderBy: { effectiveFrom: "desc" },
  });
}

export const employerCostRuleSchema = z.object({
  version: z.string().min(1),
  itfPct: z.coerce.number().min(0).max(100),
  nsitfPct: z.coerce.number().min(0).max(100),
  nhfMedicalPct: z.coerce.number().min(0).max(100).default(0),
  insurancePct: z.coerce.number().min(0).max(100),
  uniformKitsPct: z.coerce.number().min(0).max(100),
  recruitmentTrainingPct: z.coerce.number().min(0).max(100),
  leaveRelieverPct: z.coerce.number().min(0).max(100),
  outsourcingLeaveAllowancePct: z.coerce.number().min(0).max(100),
  effectiveFrom: z.string().min(10),
  effectiveTo: optionalDate,
});

/** Adds a NEW employer-cost rule version; the previous open version is end-dated, never edited. */
export async function createEmployerCostRule(ctx: Ctx, raw: z.input<typeof employerCostRuleSchema>) {
  assertCan(ctx, "settings.manage");
  const { effectiveTo: toRaw, ...v } = employerCostRuleSchema.parse(raw);
  const from = d(v.effectiveFrom);
  return db.$transaction(async (tx) => {
    if (toRaw) {
      const to = d(toRaw);
      const all = await tx.employerCostRule.findMany({ where: { organizationId: ctx.orgId }, select: { version: true, effectiveFrom: true, effectiveTo: true } });
      await assertFillFits(tx, ctx.orgId, all.map((r) => ({ label: `employer cost rule version ${r.version}`, from: r.effectiveFrom, to: r.effectiveTo })), from, to);
      const filler = await tx.employerCostRule.create({ data: { organizationId: ctx.orgId, ...v, effectiveFrom: from, effectiveTo: to } });
      await logAudit(ctx, { action: "EMPLOYER_COST_RULE_CHANGE", entity: "EmployerCostRule", entityId: filler.id, oldValue: [], newValue: { ...filler, gapFill: true } }, tx);
      return filler;
    }
    const open = await tx.employerCostRule.findMany({
      where: { organizationId: ctx.orgId, effectiveTo: null },
    });
    await assertNotBackdated(tx, ctx.orgId, from, await tx.employerCostRule.count({ where: { organizationId: ctx.orgId } }));
    for (const r of open) {
      if (r.effectiveFrom >= from)
        throw new BusinessError("An open employer cost rule already starts on or after this date.");
      await tx.employerCostRule.update({
        where: { id: r.id },
        data: { effectiveTo: new Date(from.getTime() - 86400000) },
      });
    }
    const rule = await tx.employerCostRule.create({
      data: { organizationId: ctx.orgId, ...v, effectiveFrom: from },
    });
    await logAudit(
      ctx,
      {
        action: "EMPLOYER_COST_RULE_CHANGE",
        entity: "EmployerCostRule",
        entityId: rule.id,
        oldValue: open,
        newValue: rule,
      },
      tx,
    );
    return rule;
  });
}
