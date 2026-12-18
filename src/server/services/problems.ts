/**
 * The Problems page (docs/plans/problems-page.md): what is wrong in the company's setup and data that will stop or spoil a payroll or an invoice. READ-ONLY.
 * It adds no check of its own. Each row comes from a check that already exists, so the page cannot disagree with the payroll:
 *   1. the four rule books for the next payroll date (payroll-setup.ts)              -> blocks payroll
 *   2. the People check for the earliest open period (payroll-precheck.ts)           -> critical blocks payroll, the rest is worth a look
 *   3. open findings on runs not yet approved (PayrollValidationIssue)               -> critical blocks payroll; an unexplained variance blocks sign-off; the rest is worth a look
 *   4. open reconciliation findings (they block the waiver, the tie-out and archiving) -> blocks sign-off
 *      open payroll input issues (tracking only, they block nothing)                  -> worth a look
 *   5. locked payrolls with no invoices, for payment officers (the invoice readiness check, which asks the planner and posting engine Generate uses) -> blocks invoicing if refused, else worth a look
 * A row never carries a person's name, the finding's own message, or text typed by a person: only the kind of fault, how many, and where to fix it.
 * Needs payroll.view, like the People check and the setup card. Everything is for the caller's company only.
 */
import type { Ctx } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { runStatusesBefore } from "@/lib/run-status";
import { refForCode } from "@/lib/problem-catalog";
import { arrange, headline, titleForCode, withoutRepeats, type ProblemGroup, type ProblemRow, type ProblemSeverity } from "@/lib/problems";
import { assertCan, db } from "./_base";
import { payrollSetupStatus, setupDateFor } from "./payroll-setup";
import { peopleCheck } from "./payroll-precheck";
import { invoiceReadiness } from "./invoice-readiness";

const CAP = 5000; // a company with more open findings than this still gets a page, built from the first 5,000

async function setupRows(ctx: Ctx): Promise<ProblemRow[]> {
  const { date, start } = await setupDateFor(ctx);
  const { items } = await payrollSetupStatus(ctx, date, start);
  return items
    .filter((i) => i.state !== "OK")
    .map((i): ProblemRow => {
      const code = `RULE_MISSING_${i.kind}`;
      return {
        key: `setup:${i.kind}`,
        source: "SETUP",
        group: "BLOCKS_PAYROLL",
        severity: "CRITICAL",
        code,
        title: `${i.name} is not in place`,
        detail: i.text,
        count: 1,
        unit: "rule book",
        ref: refForCode(code),
        fixHref: i.fixHref,
        fixLabel: `Open ${i.where}`,
      };
    });
}

async function peopleRows(ctx: Ctx): Promise<ProblemRow[]> {
  const period = await db.payrollPeriod.findFirst({ where: { organizationId: ctx.orgId, status: "OPEN" }, orderBy: { endDate: "asc" }, select: { id: true } });
  if (!period) return [];
  const check = await peopleCheck(ctx, period.id);
  const byCode = new Map<string, typeof check.findings>();
  for (const f of check.findings) byCode.set(f.code, [...(byCode.get(f.code) ?? []), f]);
  return [...byCode].map(([code, fs]): ProblemRow => {
    const people = new Set(fs.filter((f) => f.employeeId).map((f) => f.employeeId));
    const critical = fs.some((f) => f.severity === "CRITICAL");
    const severity: ProblemSeverity = critical ? "CRITICAL" : fs.some((f) => f.severity === "WARNING") ? "WARNING" : "INFO";
    // a finding about a person is fixed from the People check card (it names them there, to the people who may see payroll); a queue notice has its own page
    const queue = people.size === 0;
    return {
      key: `people:${period.id}:${code}`,
      source: "PEOPLE_CHECK",
      group: critical ? "BLOCKS_PAYROLL" : "WORTH_A_LOOK",
      severity,
      code,
      title: titleForCode(code),
      detail: `Found by the People check for ${check.periodName}.`,
      count: queue ? 1 : people.size,
      unit: queue ? "item" : "person",
      scope: period.id,
      fixHref: queue ? (fs[0].fixHref ?? "/payroll/periods") : "/payroll/periods",
      fixLabel: queue ? "Open the page" : "Open the People check",
    };
  });
}

async function runFindingRows(ctx: Ctx): Promise<ProblemRow[]> {
  const issues = await db.payrollValidationIssue.findMany({
    where: { organizationId: ctx.orgId, resolved: false, overridden: false, policyRef: null, run: { status: { in: runStatusesBefore("APPROVED") } } },
    select: { code: true, severity: true, employeeId: true, requiresExplanation: true, explanation: true, runId: true, run: { select: { runNumber: true, periodId: true, period: { select: { name: true } } } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: CAP,
  });
  const groups = new Map<string, { rows: typeof issues; group: ProblemGroup }>();
  for (const i of issues) {
    const group: ProblemGroup = i.severity === "CRITICAL" ? "BLOCKS_PAYROLL" : i.severity === "WARNING" && i.requiresExplanation && !i.explanation ? "BLOCKS_SIGN_OFF" : "WORTH_A_LOOK";
    const k = `${i.runId}|${i.code}|${i.severity}|${group}`;
    const g = groups.get(k) ?? { rows: [], group };
    g.rows.push(i);
    groups.set(k, g);
  }
  return [...groups].map(([k, g]): ProblemRow => {
    const first = g.rows[0];
    const people = new Set(g.rows.filter((r) => r.employeeId).map((r) => r.employeeId));
    return {
      key: `run:${k}`,
      source: "RUN_FINDING",
      group: g.group,
      severity: first.severity,
      code: first.code,
      title: titleForCode(first.code),
      detail: `${first.run.period.name}, run ${first.run.runNumber}.`,
      count: people.size || g.rows.length,
      unit: people.size ? "person" : "finding",
      scope: first.run.periodId,
      fixHref: `/payroll/runs/${first.runId}`,
      fixLabel: "Open the payroll run",
    };
  });
}

async function reconciliationRows(ctx: Ctx): Promise<ProblemRow[]> {
  const open = await db.reconciliationFinding.findMany({
    where: { organizationId: ctx.orgId, status: "OPEN" },
    select: { runId: true, run: { select: { runNumber: true, period: { select: { name: true } } } } },
    orderBy: [{ raisedAt: "asc" }, { id: "asc" }], take: CAP,
  });
  const byRun = new Map<string, { n: number; label: string }>();
  for (const f of open) byRun.set(f.runId, { n: (byRun.get(f.runId)?.n ?? 0) + 1, label: `${f.run.period.name}, run ${f.run.runNumber}.` });
  return [...byRun].map(([runId, v]): ProblemRow => ({
    key: `recon:${runId}`,
    source: "RECONCILIATION",
    group: "BLOCKS_SIGN_OFF",
    severity: "CRITICAL",
    code: "RECONCILIATION_FINDING_OPEN",
    title: "A critical finding is open on a payroll",
    detail: `${v.label} It blocks the waiver, the tie-out and archiving until it is resolved.`,
    count: v.n,
    unit: "finding",
    fixHref: `/payroll/runs/${runId}`,
    fixLabel: "Open the payroll run",
  }));
}

async function inputIssueRows(ctx: Ctx): Promise<ProblemRow[]> {
  const open = await db.payrollInputIssue.findMany({ where: { organizationId: ctx.orgId, status: "OPEN" }, select: { periodId: true, period: { select: { name: true } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: CAP });
  const byPeriod = new Map<string, { n: number; name: string }>();
  for (const i of open) byPeriod.set(i.periodId, { n: (byPeriod.get(i.periodId)?.n ?? 0) + 1, name: i.period.name });
  return [...byPeriod].map(([periodId, v]): ProblemRow => ({
    key: `input:${periodId}`,
    source: "INPUT_ISSUE",
    group: "WORTH_A_LOOK",
    severity: "WARNING",
    code: "INPUT_ISSUE_OPEN",
    title: "Payroll input issues are still open",
    detail: `${v.name}. They are tracked on the payroll calendar and block nothing.`,
    count: v.n,
    unit: "input issue",
    fixHref: `/payroll/calendar/${periodId}`,
    fixLabel: "Open the payroll calendar",
  }));
}

const BLOCKED_TITLE: Record<string, string> = {
  TAX_RATE: "A tax rate is missing for invoicing",
  PERIOD: "The accounting period is closed for invoicing",
  LEDGER: "A ledger account stops invoices posting",
  OTHER: "Invoicing is refused for a locked payroll",
};

/** Invoicing rows come from the invoice readiness check, so they say what Generate and Approve would say. A payroll with nothing to bill is not a problem and is left out. */
async function invoicingRows(ctx: Ctx): Promise<ProblemRow[]> {
  if (!can(ctx.role, "payment.manage")) return [];
  const { runs } = await invoiceReadiness(ctx);
  const rows: ProblemRow[] = [];
  const ready = runs.filter((r) => r.state === "READY");
  if (ready.length)
    rows.push({
      key: "invoicing:ready",
      source: "INVOICING",
      group: "WORTH_A_LOOK",
      severity: "INFO",
      code: "READY_TO_INVOICE",
      title: "Locked payrolls are ready to be invoiced",
      detail: "Nothing stops the invoices from being generated.",
      count: ready.length,
      unit: "payroll",
      fixHref: "/finance/invoices",
      fixLabel: "Open Client invoices",
    });
  const byKind = new Map<string, { runs: Set<string>; first: (typeof runs)[number]["reasons"][number] }>();
  for (const r of runs.filter((x) => x.state === "BLOCKED"))
    for (const reason of r.reasons.filter((x) => x.kind !== "NOTHING_TO_BILL")) {
      const g = byKind.get(reason.kind) ?? { runs: new Set<string>(), first: reason };
      g.runs.add(r.runId);
      byKind.set(reason.kind, g);
    }
  for (const [kind, g] of byKind)
    rows.push({
      key: `invoicing:blocked:${kind}`,
      source: "INVOICING",
      group: "BLOCKS_INVOICING",
      severity: "WARNING",
      code: `INVOICE_BLOCKED_${kind}`,
      title: BLOCKED_TITLE[kind] ?? BLOCKED_TITLE.OTHER,
      detail: g.first.text,
      count: g.runs.size,
      unit: "payroll",
      fixHref: g.first.fixHref,
      fixLabel: g.first.fixLabel,
    });
  return rows;
}

type Page = Awaited<ReturnType<typeof problemsFor>>;
const MEMO_MS = 60_000;
const MEMO_MAX = 500;
const memo = new Map<string, { at: number; page: Page }>();

/** For the dashboard card only: the page as it stood up to a minute ago, per company and role (the invoicing rows depend on the role), so the busiest page does not read every person each time. The Problems page itself is always fresh. */
export async function problemsForCard(ctx: Ctx, now: number = Date.now()): Promise<Page> {
  assertCan(ctx, "payroll.view");
  const key = `${ctx.orgId}|${ctx.role}`;
  const hit = memo.get(key);
  if (hit && now - hit.at < MEMO_MS) return hit.page;
  const page = await problemsFor(ctx);
  if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value as string);
  memo.set(key, { at: now, page });
  return page;
}

export async function problemsFor(ctx: Ctx) {
  assertCan(ctx, "payroll.view");
  const [setup, people, runs, recon, input, invoicing] = await Promise.all([setupRows(ctx), peopleRows(ctx), runFindingRows(ctx), reconciliationRows(ctx), inputIssueRows(ctx), invoicingRows(ctx)]);
  const groups = arrange([...setup, ...withoutRepeats(people, runs), ...runs, ...recon, ...input, ...invoicing]);
  return { groups, headline: headline(groups) };
}
