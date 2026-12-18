/**
 * The Problems page (docs/plans/problems-page.md): what is wrong in a company's setup and data that will stop or spoil a payroll or an invoice. Pure: no database, no server code.
 * Which group a problem sits in is decided where it is read (src/server/services/problems.ts), from the source's own meaning of "blocks"; this file only orders, de-duplicates and words them.
 * A row carries no name, no amount and no free text typed by a person: it says what kind of fault, how many, and where to fix it.
 */
export type ProblemGroup = "BLOCKS_PAYROLL" | "BLOCKS_INVOICING" | "BLOCKS_SIGN_OFF" | "WORTH_A_LOOK";
export type ProblemSeverity = "CRITICAL" | "WARNING" | "INFO";
export type ProblemSource = "SETUP" | "PEOPLE_CHECK" | "RUN_FINDING" | "INPUT_ISSUE" | "RECONCILIATION" | "INVOICING";

export interface ProblemRow {
  /** Stable within the page; used as the list key. */
  key: string;
  source: ProblemSource;
  group: ProblemGroup;
  severity: ProblemSeverity;
  /** The fault's own code (the same one the payroll run uses, where it has one). */
  code: string;
  title: string;
  detail: string;
  count: number;
  /** What is counted, singular ("person", "payroll", "rule book"). */
  unit: string;
  /** The payroll period this belongs to, where it has one: two sources reporting the same fault for the same period are shown once. */
  scope?: string;
  /** The hand-written catalog reference (PAY-001 ...), where there is one. */
  ref?: string;
  fixHref: string;
  fixLabel: string;
}

export const GROUP_ORDER: readonly ProblemGroup[] = ["BLOCKS_PAYROLL", "BLOCKS_INVOICING", "BLOCKS_SIGN_OFF", "WORTH_A_LOOK"];

export const GROUP_TITLE: Record<ProblemGroup, string> = {
  BLOCKS_PAYROLL: "Blocks payroll",
  BLOCKS_INVOICING: "Blocks invoicing",
  BLOCKS_SIGN_OFF: "Blocks sign-off",
  WORTH_A_LOOK: "Worth a look",
};

const SEVERITY_RANK: Record<ProblemSeverity, number> = { CRITICAL: 0, WARNING: 1, INFO: 2 };

export interface ProblemGroupRows {
  group: ProblemGroup;
  title: string;
  rows: ProblemRow[];
}

/** The page: groups in the fixed order (empty ones left out); inside a group, by severity, then by how many are affected (most first), then by title. The same rows in any order give the same page. */
export function arrange(rows: readonly ProblemRow[]): ProblemGroupRows[] {
  return GROUP_ORDER.map((group) => ({
    group,
    title: GROUP_TITLE[group],
    rows: rows
      .filter((r) => r.group === group)
      .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.count - a.count || a.title.localeCompare(b.title) || a.key.localeCompare(b.key)),
  })).filter((g) => g.rows.length > 0);
}

/**
 * Once a payroll run exists for a period, it reports the same faults (same codes) the People check would. Show the run's, hide the People check's copy. A row with no period is never hidden,
 * because there is nothing to compare it on. The inputs are not changed.
 */
export function withoutRepeats(peopleRows: readonly ProblemRow[], runRows: readonly ProblemRow[]): ProblemRow[] {
  const seen = new Set(runRows.filter((r) => r.scope).map((r) => `${r.scope}|${r.code}`));
  return peopleRows.filter((r) => !r.scope || !seen.has(`${r.scope}|${r.code}`));
}

const IRREGULAR_PLURAL: Record<string, string> = { person: "people" };

export function countText(r: Pick<ProblemRow, "count" | "unit">): string {
  const unit = r.count === 1 ? r.unit : (IRREGULAR_PLURAL[r.unit] ?? `${r.unit}s`);
  return `${r.count} ${unit}`;
}

const problems = (n: number) => `${n} ${n === 1 ? "problem" : "problems"}`;

/** One sentence for the top of the page and the dashboard card: what blocks payroll first, then invoicing, then sign-off, else what is merely worth a look. */
export function headline(groups: readonly ProblemGroupRows[]): string {
  const n = (g: ProblemGroup) => groups.find((x) => x.group === g)?.rows.length ?? 0;
  if (n("BLOCKS_PAYROLL")) return `${problems(n("BLOCKS_PAYROLL"))} ${n("BLOCKS_PAYROLL") === 1 ? "blocks" : "block"} the next payroll.`;
  if (n("BLOCKS_INVOICING")) return `${problems(n("BLOCKS_INVOICING"))} ${n("BLOCKS_INVOICING") === 1 ? "blocks" : "block"} invoicing.`;
  if (n("BLOCKS_SIGN_OFF")) return `${problems(n("BLOCKS_SIGN_OFF"))} ${n("BLOCKS_SIGN_OFF") === 1 ? "blocks" : "block"} sign-off.`;
  const look = n("WORTH_A_LOOK");
  if (look) return `Nothing blocks payroll or invoices. ${look} ${look === 1 ? "thing is" : "things are"} worth a look.`;
  return "Nothing is blocking your payroll or invoices.";
}

const CODE_TITLE: Record<string, string> = {
  BANK_MISSING: "No bank account",
  BANK_INVALID: "Bank account number is not valid",
  BANK_RECENTLY_CHANGED: "Bank details changed recently",
  DUPLICATE_BANK_ACCOUNT: "The same bank account is on more than one person",
  NO_DEPLOYMENT: "Not deployed to a site",
  WORK_AFTER_EXIT: "Work recorded after the person left",
  PAY_RATE_ENDING: "A personal pay rate is about to end",
  OVERTIME_PENDING: "Overtime waiting for approval",
  ARREARS_PENDING: "Arrears waiting for approval",
  DEDUCTION_PENDING: "Deductions waiting for approval",
};

/** Fixed wording for a fault's code (a finding's own message names the person, so the page never uses it). An unknown code becomes plain words: NO_RATE -> "No rate". */
export function titleForCode(code: string): string {
  if (CODE_TITLE[code]) return CODE_TITLE[code];
  const words = code.trim().toLowerCase().replace(/_+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "A payroll finding";
}
