/**
 * INVOICE READINESS (docs/plans/phase-e-invoicing.md, E2): for each locked payroll that has no invoices yet, could Generate (and then Approve) go through
 * today, and if not, why and where is it fixed?
 *
 * It decides nothing itself. It asks the planner that Generate uses (planInvoices) and the posting engine that Approve uses (validateArInvoice), and turns
 * their refusals into reasons, in their own words. Each payroll is checked inside a transaction that is ALWAYS rolled back, so nothing is kept even where the
 * engine would create a missing fiscal year while it looks. It writes no audit row. Needs payment.manage, like Generate. Company-scoped.
 * It carries no person's name and no amount: only the payroll, how many clients it would invoice, and the reasons.
 */
import type { Ctx } from "@/lib/auth/context";
import { classifyRefusal, readinessHeadline, readinessState, type ReadinessCounts, type ReadinessState, type Reason } from "@/lib/invoice-readiness";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { planInvoices, unbilledRuns } from "./billing";
import { validateArInvoice } from "./gl-posting";

const MAX_RUNS = 12; // the oldest locked payrolls without invoices; a company with more still gets a page, built from these

export interface RunReadiness {
  runId: string;
  periodName: string;
  runNumber: number;
  state: ReadinessState;
  /** How many clients would be invoiced. */
  clients: number;
  reasons: Reason[];
  fixHref: string;
}

class RollBack extends Error {}

/** Runs `work` in a transaction and always undoes it, returning what `work` returned. */
async function inRolledBackTransaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  let out: T | undefined;
  let done = false;
  try {
    await db.$transaction(async (tx) => {
      out = await work(tx);
      done = true;
      throw new RollBack();
    });
  } catch (e) {
    if (!(e instanceof RollBack)) throw e;
  }
  if (!done) throw new Error("The readiness check did not finish.");
  return out as T;
}

const reasonFrom = (key: string, message: string): Reason => ({ key, text: message, ...classifyRefusal(message) });

async function check(ctx: Ctx, runId: string): Promise<{ clients: number; reasons: Reason[] }> {
  return inRolledBackTransaction(async (tx) => {
    try {
      const plan = await planInvoices(ctx, tx, runId, {}, true);
      const reasons: Reason[] = [];
      const seen = new Set<string>();
      for (const p of plan.plans) {
        try {
          await validateArInvoice(ctx, tx, { id: "readiness-check", clientId: p.clientId, invoiceNumber: "(not yet numbered)", invoiceDate: plan.invoiceDate, subtotal: p.subtotal, vatAmount: p.vatAmount, totalAmount: p.totalAmount, lines: p.lines });
        } catch (e) {
          if (!(e instanceof BusinessError)) throw e;
          if (!seen.has(e.message)) {
            seen.add(e.message);
            reasons.push(reasonFrom(`posting:${reasons.length}`, e.message)); // one reason per distinct refusal, not one per client
          }
        }
      }
      return { clients: plan.plans.length, reasons };
    } catch (e) {
      if (!(e instanceof BusinessError)) throw e;
      return { clients: 0, reasons: [reasonFrom("plan", e.message)] };
    }
  });
}

export async function invoiceReadiness(ctx: Ctx) {
  assertCan(ctx, "payment.manage");
  const runs = (await unbilledRuns(ctx)).slice(0, MAX_RUNS);
  const out: RunReadiness[] = [];
  for (const r of runs) {
    const { clients, reasons } = await check(ctx, r.id);
    out.push({ runId: r.id, periodName: r.period.name, runNumber: r.runNumber, state: readinessState(reasons), clients, reasons, fixHref: `/payroll/runs/${r.id}` });
  }
  const counts: ReadinessCounts = { READY: 0, BLOCKED: 0, NOTHING_TO_BILL: 0 };
  for (const r of out) counts[r.state]++;
  return { runs: out, counts, headline: readinessHeadline(counts) };
}
