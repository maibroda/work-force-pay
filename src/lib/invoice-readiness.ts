/**
 * INVOICE READINESS, the pure parts (docs/plans/phase-e-invoicing.md, E2). The page asks the invoice planner and the posting engine
 * whether a locked payroll could be invoiced now; whatever they refuse with is turned into a reason here: what kind it is, and where it is fixed.
 * Nothing here decides whether a payroll can be invoiced. That is always the planner's and the engine's answer, in their own words.
 */

export type ReasonKind = "TAX_RATE" | "PERIOD" | "LEDGER" | "NOTHING_TO_BILL" | "OTHER";
export type ReadinessState = "READY" | "BLOCKED" | "NOTHING_TO_BILL";

export interface Reason {
  key: string;
  kind: ReasonKind;
  /** The refusal in the planner's or the engine's own words. Never carries a person's name. */
  text: string;
  fixHref: string;
  fixLabel: string;
}

const RULES: Array<{ test: RegExp; kind: ReasonKind; fixHref: string; fixLabel: string }> = [
  { test: /^no billable client charges/i, kind: "NOTHING_TO_BILL", fixHref: "/finance/invoices", fixLabel: "Open Client invoices" },
  { test: /^no (vat|withholding tax) rate is in force|tax code named by the billing rule/i, kind: "TAX_RATE", fixHref: "/accounting/tax-codes", fixLabel: "Open Tax codes & rates" },
  { test: /\bis (soft closed|closed|locked)\b|has been closed|^no accounting period covers/i, kind: "PERIOD", fixHref: "/accounting/periods", fixLabel: "Open Accounting periods" },
  { test: /^gl account\b|chart of accounts/i, kind: "LEDGER", fixHref: "/accounting/accounts", fixLabel: "Open the Chart of accounts" },
];

/** What a refusal stands for. Anything not recognised stays as it is (kind OTHER), pointing at the invoices page. */
export function classifyRefusal(message: string): Pick<Reason, "kind" | "fixHref" | "fixLabel"> {
  const text = message.trim();
  for (const r of RULES) if (r.test.test(text)) return { kind: r.kind, fixHref: r.fixHref, fixLabel: r.fixLabel };
  return { kind: "OTHER", fixHref: "/finance/invoices", fixLabel: "Open Client invoices" };
}

/** Any real fault makes the payroll BLOCKED; only "nothing billable" on its own is NOTHING_TO_BILL; none at all is READY. */
export function readinessState(reasons: Reason[]): ReadinessState {
  if (reasons.some((r) => r.kind !== "NOTHING_TO_BILL")) return "BLOCKED";
  return reasons.length ? "NOTHING_TO_BILL" : "READY";
}

export type ReadinessCounts = Record<ReadinessState, number>;

/** One or two plain sentences for the top of the panel. The first names "payroll(s)"; a later one just gives the number. */
export function readinessHeadline(c: ReadinessCounts): string {
  const parts: string[] = [];
  const who = (n: number) => (parts.length ? String(n) : `${n} ${n === 1 ? "payroll" : "payrolls"}`);
  if (c.READY) parts.push(`${who(c.READY)} ${c.READY === 1 ? "is" : "are"} ready to invoice.`);
  if (c.BLOCKED) parts.push(`${who(c.BLOCKED)} cannot be invoiced yet.`);
  if (c.NOTHING_TO_BILL) parts.push(`${who(c.NOTHING_TO_BILL)} ${c.NOTHING_TO_BILL === 1 ? "has" : "have"} nothing to bill.`);
  return parts.length ? parts.join(" ") : "No locked payroll is waiting to be invoiced.";
}
