/**
 * Legal governance, PIECE G6: the compliance dashboard's filters and counts. Pure: no database. The filters are the status of a policy's latest review, its category, and the date range of that review. A policy with no review has no date, so a date range leaves it out.
 * The counts only describe what the register already records (G1 to G5); nothing here detects anything new.
 */
import { OUTCOMES } from "./compliance-labels";

export interface DashboardPolicy {
  ref: string;
  name: string;
  category: string;
  status: string;
  /** YYYY-MM-DD of the latest review, or null while it is outstanding. */
  reviewedOn: string | null;
  valuesState: string;
  openFindings: number;
}

export interface DashboardFilters {
  status?: string;
  category?: string;
  from?: string;
  to?: string;
}

const isRealDate = (s: string | undefined): s is string => {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === s;
};

/** Reads the filters from the address. A value it does not know is ignored, so a wrong address shows everything instead of nothing. */
export function parseDashboardFilters(sp: Record<string, string | undefined>): DashboardFilters {
  const out: DashboardFilters = {};
  if (sp.status && (OUTCOMES as readonly string[]).includes(sp.status)) out.status = sp.status;
  if (sp.category && sp.category.trim()) out.category = sp.category.trim().slice(0, 40);
  if (isRealDate(sp.from)) out.from = sp.from;
  if (isRealDate(sp.to)) out.to = sp.to;
  return out;
}

export function filterPolicies(rows: readonly DashboardPolicy[], f: DashboardFilters): DashboardPolicy[] {
  return rows.filter((r) => {
    if (f.status && r.status !== f.status) return false;
    if (f.category && r.category !== f.category) return false;
    if (f.from || f.to) {
      if (!r.reviewedOn) return false;
      if (f.from && r.reviewedOn < f.from) return false;
      if (f.to && r.reviewedOn > f.to) return false;
    }
    return true;
  });
}

export interface DashboardSummary {
  total: number;
  byStatus: Record<(typeof OUTCOMES)[number], number>;
  /** Policies whose settings differ from the values the latest review approved. */
  differing: number;
  /** Policies that are settings but whose latest review recorded no values to compare (a conflict and an outstanding review record none). */
  valuesMissing: number;
  openFindings: number;
}

export function summarisePolicies(rows: readonly DashboardPolicy[]): DashboardSummary {
  const byStatus = { OUTSTANDING: 0, APPROVED_AS_BUILT: 0, APPROVED_WITH_AMENDMENTS: 0, CONFLICT: 0 };
  for (const r of rows) if (r.status in byStatus) byStatus[r.status as keyof typeof byStatus] += 1;
  return {
    total: rows.length,
    byStatus,
    differing: rows.filter((r) => r.valuesState === "DIFFERENT").length,
    valuesMissing: rows.filter((r) => r.valuesState === "MISSING").length,
    openFindings: rows.reduce((a, r) => a + r.openFindings, 0),
  };
}
