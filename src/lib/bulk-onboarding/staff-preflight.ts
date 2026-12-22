/**
 * Bulk onboarding 3b-4a: the pre-flight before the guards are posted (docs/plans/bulk-onboarding-3b4-guards-posting.md, sections 2 and 3).
 *
 * It reads the checked workbook and what the company already holds, decides, and writes nothing. It REFUSES the whole guards step, before a single person is made, and names row numbers and
 * columns only. A refusal never repeats a name, a national ID number, an account number or a PIN; the one exception is the staff number of the person who already holds a repeated national ID,
 * which is the company's own reference and what the payroll officer needs to find them.
 *
 * What it refuses:
 *  - NO_CONTRACT_RATE: a guard with no contract rate in force for client and grade and no personal gross (the checker's warning of 3b-3, now a refusal; the rule is shared in contract-rate-check.ts).
 *  - ROTATING_UNMAPPED: a guard on a "Rotating" shift whose site has no shift mapping (Day, Night or Full). The pay and attendance records have no Rotating shift, so the payroll officer says which one.
 *  - STAFF_NUMBER_FORMAT: a staff number that is not in the company's numbering format (prefix, separator, at least the set number of digits).
 *  - STAFF_NUMBER_REPEATED: a number used a second time in the file (the first use is not refused).
 *  - STAFF_NUMBER_TAKEN: a number that already belongs to someone in the company who this batch did not make (decided 2026-12-19: the whole step is refused, nobody is updated).
 *  - NIN_HELD: a national ID number that a different person in the company already holds (found by the existing hash of the number, in the same company only).
 *  - ACCOUNT_HELD: a bank account that a different person in the company already holds (the same company-only lookup the upload check uses).
 *  - ACCOUNT_REPEATED: a bank account used a second time in the file (the first use is not refused). The founder's 3b rule: an exact duplicate of staff number, NIN or bank account blocks the whole
 *    batch. The upload check still only warns; this step refuses.
 * A guard that THIS batch already made (a re-post after a failure) is recognised by its number and skipped completely, so posting again resumes where it stopped.
 * Pure: no database and no framework. The caller supplies what the company holds.
 */
import type { ParsedRow, ParsedWorkbook } from "./reader";
import { judgedDayWithNoContractRate, type ContractRateLine } from "./contract-rate-check";
import { toIsoDate } from "./validate";

export type PreflightCode = "NO_CONTRACT_RATE" | "ROTATING_UNMAPPED" | "STAFF_NUMBER_FORMAT" | "STAFF_NUMBER_REPEATED" | "STAFF_NUMBER_TAKEN" | "NIN_HELD" | "ACCOUNT_HELD" | "ACCOUNT_REPEATED";

export interface PreflightRefusal {
  sheet: "GUARDS";
  /** The workbook row. */
  row: number;
  code: PreflightCode;
  /** The heading of the column the problem is in, when it is in one column. */
  column?: string;
  message: string;
}

export interface StaffPreflightReference {
  /** Today, YYYY-MM-DD (West Africa Time). */
  today: string;
  contractRates: readonly ContractRateLine[];
  /** The payroll officer's answer for "Rotating": site code (any case) to Day, Night or Full. Null when none has been given. */
  shiftMapping: Readonly<Record<string, string>> | null;
  /** The company's EMPLOYEE numbering rule. */
  numberRule: { prefix: string; separator: string; digits: number };
  /** Every staff number already in the company, with whether THIS batch made that person. */
  existingNumbers: ReadonlyMap<string, { fromThisBatch: boolean }>;
  /** National ID number (as typed in the file) to the staff number of the person in the company who holds it. Only the numbers that appear in the file need be given. */
  ninHolders: ReadonlyMap<string, string>;
  /** Bank account number to the staff number of the person in the company who holds it. */
  accountHolders: ReadonlyMap<string, string>;
}

export interface StaffPreflightResult {
  ok: boolean;
  refusals: PreflightRefusal[];
}

const SHIFT_TARGETS = new Set(["day", "night", "full"]);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The company's number format as a test: prefix and separator as plain text, then at least `digits` digits. A company with no prefix has digits only. */
function numberFormat(rule: StaffPreflightReference["numberRule"]): RegExp {
  const head = rule.prefix ? `${escapeRe(rule.prefix)}${escapeRe(rule.separator)}` : "";
  return new RegExp(`^${head}\\d{${Math.max(rule.digits, 1)},}$`);
}

export function staffPreflight(parsed: ParsedWorkbook, ref: StaffPreflightReference): StaffPreflightResult {
  const refusals: PreflightRefusal[] = [];
  const guards: ParsedRow[] = parsed.sheets.GUARDS?.rows ?? [];
  const format = numberFormat(ref.numberRule);
  const mapping = new Map(Object.entries(ref.shiftMapping ?? {}).map(([site, to]) => [site.trim().toLowerCase(), to.trim().toLowerCase()]));
  const seen = new Set<string>();
  const seenAccounts = new Set<string>();
  const exampleNumber = `${ref.numberRule.prefix ? ref.numberRule.prefix + ref.numberRule.separator : ""}${"0".repeat(Math.max(ref.numberRule.digits - 1, 0))}1`;

  for (const r of guards) {
    const v = (k: string) => (r.values[k] ?? "").trim();
    const add = (code: PreflightCode, message: string, column?: string) => refusals.push({ sheet: "GUARDS", row: r.row, code, column, message });
    const staff = v("staff_no");

    // a guard this batch already made: nothing is checked and nothing is made again
    if (staff && ref.existingNumbers.get(staff)?.fromThisBatch) {
      seen.add(staff);
      if (v("account_no")) seenAccounts.add(v("account_no"));
      continue;
    }

    // ── the staff number ──
    if (!staff || !format.test(staff)) add("STAFF_NUMBER_FORMAT", `The staff number is not in the company's numbering format (for example ${exampleNumber}). Guards are numbered in that format.`, "Staff number");
    if (staff) {
      if (seen.has(staff)) add("STAFF_NUMBER_REPEATED", "This staff number is already used on an earlier row of the file.", "Staff number");
      seen.add(staff);
      if (ref.existingNumbers.has(staff)) add("STAFF_NUMBER_TAKEN", "This staff number already belongs to someone in the company, and this file did not make them. Posting never changes an existing person, so use a new number.", "Staff number");
    }

    // ── a person already in the company holds this NIN ──
    const nin = v("nin");
    const holder = nin ? ref.ninHolders.get(nin) : undefined;
    if (holder && holder !== staff) add("NIN_HELD", `The national ID number on this row is already held by staff number ${holder} in this company. Check whether this is the same person.`, "NIN");

    // ── the bank account: one person, one account ──
    const account = v("account_no");
    if (account) {
      const accountHolder = ref.accountHolders.get(account);
      if (accountHolder && accountHolder !== staff) add("ACCOUNT_HELD", "The bank account on this row is already held by a different person in the company. Two people paid into one account is refused: check the number, or whether this is the same person.", "Account number (NUBAN)");
      if (seenAccounts.has(account)) add("ACCOUNT_REPEATED", "This bank account is already used on an earlier row of the file. Each guard needs an account of their own.", "Account number (NUBAN)");
      seenAccounts.add(account);
    }

    // a person who already exists is not made, so the pay and shift checks below do not apply to them
    if (staff && ref.existingNumbers.has(staff)) continue;

    // ── pay: a contract rate in force, or a personal gross ──
    const client = v("client_code");
    const grade = v("grade");
    const deployed = toIsoDate(v("deployment_date"));
    const exited = toIsoDate(v("exit_date"));
    if (client && grade && deployed && !v("gross_override")) {
      const judged = judgedDayWithNoContractRate({ client, grade, deployed, exited, status: v("status"), today: ref.today, rates: ref.contractRates });
      if (judged !== null) add("NO_CONTRACT_RATE", `There is no contract rate for client ${client} and grade ${grade} in force on ${judged}, and this row has no personal gross, so the pay run could not pay this guard. Enter the contract rate first or give a personal gross.`, "Grade");
    }

    // ── shift: the records have Day, Night and Full only ──
    if (v("shift").toLowerCase() === "rotating") {
      const to = mapping.get(v("site_code").toLowerCase());
      if (!to || !SHIFT_TARGETS.has(to)) add("ROTATING_UNMAPPED", `This guard is on a Rotating shift at site ${v("site_code")}, and the pay records have only Day, Night and Full. Say which of the three the site is posted as.`, "Shift pattern");
    }
  }

  refusals.sort((a, b) => a.row - b.row || a.code.localeCompare(b.code));
  return { ok: refusals.length === 0, refusals };
}
