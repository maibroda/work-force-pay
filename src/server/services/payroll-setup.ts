/**
 * Payroll setup status (Phase A of docs/plans/payroll-setup-phase-a.md). READ-ONLY: it reads the four rule books of the caller's company and reports which cover a payroll date.
 * It writes nothing and changes no figure. The judgement itself is the pure src/lib/payroll/setup-readiness.ts.
 */
import type { Ctx } from "@/lib/auth/context";
import { assertCan, BusinessError, db } from "./_base";
import { setupItems, setupRefusal, setupReady, type SetupItem, type Span } from "@/lib/payroll/setup-readiness";

type Db = Pick<typeof db, "taxRule" | "pensionRule" | "payrollRule" | "employerCostRule">;

/** The four rule books of one company, as plain date spans. Every query is scoped to the company. */
async function spansOf(client: Db, orgId: string) {
  const sel = { effectiveFrom: true, effectiveTo: true } as const;
  const [tax, pension, payroll, employer] = await Promise.all([
    client.taxRule.findMany({ where: { organizationId: orgId }, select: { ...sel, active: true } }),
    client.pensionRule.findMany({ where: { organizationId: orgId }, select: sel }),
    client.payrollRule.findMany({ where: { organizationId: orgId }, select: sel }),
    client.employerCostRule.findMany({ where: { organizationId: orgId }, select: sel }),
  ]);
  const span = (r: { effectiveFrom: Date; effectiveTo: Date | null; active?: boolean }): Span => ({ from: r.effectiveFrom, to: r.effectiveTo, active: r.active });
  return { TAX: tax.map(span), PENSION: pension.map(span), PAYROLL: payroll.map(span), EMPLOYER_COST: employer.map(span) };
}

export async function setupItemsFor(client: Db, orgId: string, date: Date, floor: Date | null = null): Promise<SetupItem[]> {
  return setupItems(await spansOf(client, orgId), date, floor);
}

/** For the Payroll pages: whoever may see payroll sees whether the company is ready for a payroll ending on this date. */
export async function payrollSetupStatus(ctx: Ctx, date: Date, floor: Date | null = null) {
  assertCan(ctx, "payroll.view");
  const items = await setupItemsFor(db, ctx.orgId, date, floor);
  return { items, ready: setupReady(items) };
}

/** Throws one refusal naming every missing rule book, or returns when all four are in place. Used before a payroll is assembled. */
export async function assertPayrollSetupReady(client: Db, orgId: string, date: Date, periodName: string | null, floor: Date | null = null): Promise<void> {
  const items = await setupItemsFor(client, orgId, date, floor);
  const text = setupRefusal(items, periodName, date);
  if (!text) return;
  const first = items.find((i) => i.state !== "OK");
  throw new BusinessError(text, {
    code: "PAYROLL_SETUP_INCOMPLETE",
    title: "The payroll cannot start yet",
    cause: "One or more of the four rule books (PAYE, pension, payroll rules, employer costs) does not cover the last day of the period.",
    nextStep: "Fix the first one below, then open the Payroll setup card for the rest.",
    fixPath: first?.fixHref,
    fixLabel: first ? `Fix: ${first.name}` : undefined,
    retry: false,
  });
}

/**
 * The date the Payroll pages judge readiness for: the end of the EARLIEST period that can still be run (not yet approved), because that is the first payroll the company will start;
 * with no such period, the end of the current month. Also the start of that period, which is where a new rule should take effect.
 */
export async function setupDateFor(ctx: Ctx, now: Date = new Date()): Promise<{ date: Date; start: Date; periodName: string | null }> {
  assertCan(ctx, "payroll.view");
  const p = await db.payrollPeriod.findFirst({
    where: { organizationId: ctx.orgId, status: { in: ["OPEN", "PROCESSING", "PENDING_VALIDATION", "PENDING_APPROVAL"] } },
    orderBy: { endDate: "asc" },
    select: { name: true, startDate: true, endDate: true },
  });
  if (p) return { date: p.endDate, start: p.startDate, periodName: p.name };
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  return { date: new Date(Date.UTC(y, m + 1, 0)), start: new Date(Date.UTC(y, m, 1)), periodName: null };
}
