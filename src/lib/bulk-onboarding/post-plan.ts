/**
 * Bulk onboarding, phase 3a (docs/plans/bulk-onboarding.md, section 4c): the PLAN of what posting would make from a read workbook. Pure: it gets the parsed workbook and plain data about what
 * the company already has, and returns the clients, contracts, sites, quota rows and salary structures to make, the counts, and a list of everything in the file that is NOT posted, each with
 * its reason. It reads and writes nothing, so it can be tested without a database, shown on the batch page before anyone posts, and worked out again from the stored file at posting time.
 *
 * It makes no tax or pay rule. A structure is only the file's percentages of gross (the checker has already made sure they total exactly 100); a contract is ACTIVE or EXPIRED by its own
 * end date and takes the system's defaults for the rest. Guards are not planned here: how a guard on a client site is paid is the founder's decision (section 4c, questions). The plan carries
 * nothing about a guard, so it can be shown and kept without personal data.
 */
import { pctToRate } from "../money-exact";
import type { ParsedRow, ParsedWorkbook } from "./reader";
import { SEED_COMPONENTS, type SheetKey } from "./schema";
import { toIsoDate } from "./validate";

export type QuotaShift = "ANY" | "DAY" | "NIGHT" | "ROTATING";
export type PlanClientStatus = "ACTIVE" | "INACTIVE" | "SUSPENDED" | "CLOSED";

export interface PlanClient {
  code: string;
  name: string;
  status: PlanClientStatus;
  contactPerson?: string;
  email?: string;
  startDate: string;
  region?: string;
  contract: { number: string; name: string; start: string; end: string | null; status: "ACTIVE" | "EXPIRED" };
  /** The first workbook row of the client, so a message can say "row 4". */
  row: number;
}

export interface PlanQuota {
  grade: string;
  shift: QuotaShift;
  headcount: number;
  hoursPerWeek: string | null;
  row: number;
}

export interface PlanSite {
  clientCode: string;
  code: string;
  name: string;
  address?: string;
  state?: string;
  lga?: string;
  region?: string;
  startDate?: string;
  /** The sum of the quota rows. */
  approvedStrength: number;
  quotas: PlanQuota[];
  row: number;
}

export interface PlanComponent {
  code: string;
  name: string;
  /** The file's percentage as plain text (for example "40" or "12.5"). */
  percentage: string;
  taxable: boolean;
  pensionable: boolean;
  sortOrder: number;
}

export interface PlanRoleStructure {
  grade: string;
  /** The company already has a role structure for this client and grade: it is left as it is. */
  exists: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  components: PlanComponent[];
  row: number;
}

export interface PlanStructureGroup {
  clientCode: string;
  /** The structure that belongs to the client; the role structures sit under it. It takes the components of the first grade's split. */
  parentName: string;
  roles: PlanRoleStructure[];
}

export interface NotPosted {
  sheet: SheetKey;
  code: string;
  /** The workbook rows concerned (for a whole sheet, every row). */
  rows: number[];
  reason: string;
}

export interface KindCount {
  file: number;
  create: number;
  exists: number;
}

export interface PostPlan {
  clients: PlanClient[];
  sites: PlanSite[];
  structures: PlanStructureGroup[];
  notPosted: NotPosted[];
  counts: { clients: KindCount; contracts: KindCount; sites: KindCount; quotas: KindCount; structures: KindCount };
}

/** What the plan needs to know about the company. Keys are upper case for codes; a structure is "CLIENT CODE|grade in lower case". */
export interface PlanReference {
  today: string;
  existing: {
    clients: ReadonlySet<string>;
    contracts: ReadonlyMap<string, string>;
    sites: ReadonlyMap<string, string>;
    structures: ReadonlySet<string>;
  };
}

const EARN = SEED_COMPONENTS.filter((c) => c.type === "Earning");
const STATUS: Record<string, PlanClientStatus> = { active: "ACTIVE", inactive: "INACTIVE", suspended: "SUSPENDED", closed: "CLOSED" };
const SHIFT: Record<string, QuotaShift> = { "": "ANY", day: "DAY", night: "NIGHT", rotating: "ROTATING" };

const text = (r: ParsedRow, key: string) => (r.values[key] ?? "").trim();
const up = (s: string) => s.trim().toUpperCase();
const yes = (s: string, fallback: boolean) => (s === "" ? fallback : /^y/i.test(s));
const orUndefined = (s: string) => (s === "" ? undefined : s);

export const REASONS = {
  STRUCTURE_LATER_VERSION:
    "A later version of a structure for the same client and grade. Only the first one is made now: a new version needs a contract rate to carry it, so add it from Salary structures when the contract rate step is available.",
  STRUCTURE_AMOUNTS:
    "A structure entered as fixed component amounts. A fixed amount does not follow a personal gross, so how it is paid is a pay rule that has not been decided. Enter it as a percentage split, or add it from Salary structures.",
  STRUCTURE_SITE: "A structure for one site. The system has structures for a client and a job grade, not for one site.",
  STRUCTURE_PAY_EXTRAS: "Overtime multipliers, night rate and holiday multiplier are kept in the file only: they have no place on a salary structure yet.",
  BILLING_RATE: "The client billing rate is kept in the file only: contract rates are not made in this release.",
  PAYROLL_GROUP_BATCH: "Payroll group and payment batch are kept in the file only: the system has no payroll group, and a payment batch is made for each payroll run.",
  GUARDS: "Guards are not posted in this release: how a guard on a client site is paid has to be decided first.",
  OPENING_BALANCES: "Opening balances are checked and kept with the upload, but not posted: the payroll engine cannot read them yet.",
  PERIOD_INPUTS: "Period inputs are checked and kept with the upload, but not posted yet.",
} as const;

const empty = (): PostPlan => ({
  clients: [],
  sites: [],
  structures: [],
  notPosted: [],
  counts: { clients: { file: 0, create: 0, exists: 0 }, contracts: { file: 0, create: 0, exists: 0 }, sites: { file: 0, create: 0, exists: 0 }, quotas: { file: 0, create: 0, exists: 0 }, structures: { file: 0, create: 0, exists: 0 } },
});

/** Works out what posting would make. An unreadable workbook plans nothing. A row that lacks what it needs (the checker reports it as an error) is left out, never guessed. */
export function planPosting(parsed: ParsedWorkbook, ref: PlanReference): PostPlan {
  const plan = empty();
  if (parsed.fatal.length) return plan;
  const sheets = parsed.sheets;

  // ───────────── clients and contracts ─────────────
  const regionOf = new Map<string, string>();
  for (const r of sheets.CLIENTS.rows) {
    const code = up(text(r, "client_code"));
    const name = text(r, "client_name");
    const number = up(text(r, "contract_ref"));
    const start = toIsoDate(text(r, "contract_start"));
    if (!code || !name || !number || !start || plan.clients.some((c) => c.code === code)) continue;
    const endText = text(r, "contract_end");
    const end = endText ? toIsoDate(endText) : null;
    const region = orUndefined(text(r, "region"));
    if (region) regionOf.set(code, region);
    plan.clients.push({
      code,
      name,
      status: STATUS[text(r, "status").toLowerCase()] ?? "ACTIVE",
      contactPerson: orUndefined(text(r, "billing_contact")),
      email: orUndefined(text(r, "billing_email")),
      startDate: start,
      region,
      contract: { number, name: `${name} contract ${number}`, start, end, status: end && end < ref.today ? "EXPIRED" : "ACTIVE" },
      row: r.row,
    });
  }
  plan.counts.clients = { file: plan.clients.length, create: plan.clients.filter((c) => !ref.existing.clients.has(c.code)).length, exists: plan.clients.filter((c) => ref.existing.clients.has(c.code)).length };
  plan.counts.contracts = { file: plan.clients.length, create: plan.clients.filter((c) => !ref.existing.contracts.has(c.contract.number)).length, exists: plan.clients.filter((c) => ref.existing.contracts.has(c.contract.number)).length };

  // ───────────── sites and quota ─────────────
  const bySite = new Map<string, PlanSite>();
  for (const r of sheets.SITES_QUOTA.rows) {
    const client = up(text(r, "client_code"));
    const code = up(text(r, "site_code"));
    const name = text(r, "site_name");
    const grade = text(r, "grade");
    const shift = SHIFT[text(r, "shift").toLowerCase()];
    const quota = text(r, "quota");
    if (!client || !code || !name || !grade || !shift || !/^\d+$/.test(quota)) continue;
    let site = bySite.get(code);
    if (!site) {
      site = { clientCode: client, code, name, address: orUndefined(text(r, "address")), state: orUndefined(text(r, "state")), lga: orUndefined(text(r, "lga")), region: regionOf.get(client), startDate: toIsoDate(text(r, "start_date")) ?? undefined, approvedStrength: 0, quotas: [], row: r.row };
      bySite.set(code, site);
      plan.sites.push(site);
    }
    const headcount = Number(quota);
    site.quotas.push({ grade, shift, headcount, hoursPerWeek: orUndefined(text(r, "hours_per_week")) ?? null, row: r.row });
    site.approvedStrength += headcount;
  }
  const siteExists = (s: PlanSite) => ref.existing.sites.has(s.code);
  plan.counts.sites = { file: plan.sites.length, create: plan.sites.filter((s) => !siteExists(s)).length, exists: plan.sites.filter(siteExists).length };
  const quotaRows = plan.sites.reduce((n, s) => n + s.quotas.length, 0);
  const quotaOfExisting = plan.sites.filter(siteExists).reduce((n, s) => n + s.quotas.length, 0);
  plan.counts.quotas = { file: quotaRows, create: quotaRows - quotaOfExisting, exists: quotaOfExisting };

  // ───────────── salary structures ─────────────
  const flags = new Map<string, { taxable: boolean; pensionable: boolean }>();
  for (const r of sheets.PAY_COMPONENTS.rows) flags.set(up(text(r, "component_code")), { taxable: yes(text(r, "taxable"), true), pensionable: yes(text(r, "pensionable"), false) });
  const laterRows: number[] = [];
  const amountRows: number[] = [];
  const siteRows: number[] = [];
  const extraRows: number[] = [];
  const billingRows: number[] = [];
  const byScope = new Map<string, Array<{ row: ParsedRow; from: string; amounts: boolean }>>();
  for (const r of sheets.SALARY_STRUCTURE.rows) {
    if (["ot_multiplier", "ot_multiplier_holiday", "night_rate", "holiday_multiplier"].some((k) => text(r, k) !== "")) extraRows.push(r.row);
    if (text(r, "billing_rate") !== "") billingRows.push(r.row);
    const client = up(text(r, "client_code"));
    const grade = text(r, "grade");
    const from = toIsoDate(text(r, "effective_from"));
    if (!client || !grade || !from) continue;
    const amounts = /^component/i.test(text(r, "entry_mode"));
    if (text(r, "site_code") !== "") {
      siteRows.push(r.row);
      continue;
    }
    if (amounts) amountRows.push(r.row);
    const k = `${client}|${grade.toLowerCase()}`;
    const list = byScope.get(k) ?? [];
    list.push({ row: r, from, amounts });
    byScope.set(k, list);
  }
  const groups = new Map<string, PlanStructureGroup>();
  let structuresInFile = 0;
  let structuresExisting = 0;
  for (const [k, list] of byScope) {
    list.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.row.row - b.row.row));
    const [first, ...rest] = list;
    for (const o of rest) if (!o.amounts) laterRows.push(o.row.row);
    if (first.amounts) continue;
    structuresInFile++;
    const exists = ref.existing.structures.has(k);
    if (exists) structuresExisting++;
    const client = k.split("|")[0];
    const c = plan.clients.find((x) => x.code === client);
    const components: PlanComponent[] = [];
    for (const seed of EARN) {
      const pct = text(first.row, `pct_${seed.code}`);
      if (pct === "" || !isPositive(pct)) continue;
      const f = flags.get(seed.code);
      components.push({ code: seed.code, name: seed.name, percentage: pct, taxable: f?.taxable ?? seed.taxable, pensionable: f?.pensionable ?? seed.pensionable, sortOrder: seed.order });
    }
    if (!components.length) continue;
    const to = text(first.row, "effective_to");
    let g = groups.get(client);
    if (!g) {
      g = { clientCode: client, parentName: `${c?.name ?? client} salary structure`, roles: [] };
      groups.set(client, g);
      plan.structures.push(g);
    }
    g.roles.push({ grade: text(first.row, "grade"), exists, effectiveFrom: first.from, effectiveTo: to ? toIsoDate(to) : null, components, row: first.row.row });
  }
  plan.counts.structures = { file: structuresInFile, create: structuresInFile - structuresExisting, exists: structuresExisting };

  // ───────────── what is not posted, and why ─────────────
  const note = (sheet: SheetKey, code: keyof typeof REASONS, rows: number[]) => {
    if (rows.length) plan.notPosted.push({ sheet, code, rows: [...rows].sort((a, b) => a - b), reason: REASONS[code] });
  };
  note("SALARY_STRUCTURE", "STRUCTURE_LATER_VERSION", laterRows);
  note("SALARY_STRUCTURE", "STRUCTURE_AMOUNTS", amountRows);
  note("SALARY_STRUCTURE", "STRUCTURE_SITE", siteRows);
  note("SALARY_STRUCTURE", "STRUCTURE_PAY_EXTRAS", extraRows);
  note("SALARY_STRUCTURE", "BILLING_RATE", billingRows);
  note("CLIENTS", "PAYROLL_GROUP_BATCH", sheets.CLIENTS.rows.filter((r) => text(r, "payroll_group") !== "" || text(r, "payment_batch") !== "").map((r) => r.row));
  note("GUARDS", "GUARDS", sheets.GUARDS.rows.map((r) => r.row));
  note("OPENING_BALANCES", "OPENING_BALANCES", sheets.OPENING_BALANCES.rows.map((r) => r.row));
  note("PERIOD_INPUTS", "PERIOD_INPUTS", sheets.PERIOD_INPUTS.rows.map((r) => r.row));
  return plan;
}

/** A percentage the engine can hold (at most the scale of the money rules) and more than nothing. */
function isPositive(pct: string): boolean {
  try {
    return pctToRate(pct) > 0n;
  } catch {
    return false;
  }
}
