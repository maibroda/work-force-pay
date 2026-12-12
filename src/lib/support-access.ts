import type { Permission } from "@/lib/auth/permissions";

/**
 * Break-glass support access (payroll controls P3; docs/plans/payroll-controls-p3-break-glass-design.md; founder decisions 2026-12-11 and 2026-12-12).
 *
 * A person from the platform may look at ONE company's records, read only, in named areas, for a limited time, after that company's Company Administrator says yes. This file holds the
 * pure rules: the areas and what each opens, the window, and what a request must say. It reads no database.
 */

/** The named data areas a grant can open. */
export const SUPPORT_AREAS = ["EMPLOYEES", "PAYROLL", "ATTENDANCE_INPUTS", "LEAVE", "SETTINGS", "AUDIT"] as const;
export type SupportArea = (typeof SUPPORT_AREAS)[number];

export const AREA_LABELS: Record<SupportArea, string> = {
  EMPLOYEES: "Employees (records, with bank, tax, pension and ID numbers masked)",
  PAYROLL: "Payroll (runs, payslips, register, validation issues, payment state)",
  ATTENDANCE_INPUTS: "Attendance and payroll inputs",
  LEAVE: "Leave (requests and balances)",
  SETTINGS: "Company structure and clients (read only)",
  AUDIT: "The company's audit log",
};

/**
 * The rights each area opens: VIEW rights only. Never in any area: seeing a whole identifier number (`employee.sensitive`), downloads and reports (`reports.view`), the owner's controls report,
 * and anything that writes. (The application has no read-only statutory-settings right, only `settings.manage`, so the settings area is the company's structure and clients.)
 */
export const AREA_PERMISSIONS: Record<SupportArea, Permission[]> = {
  EMPLOYEES: ["employee.view", "hr.view"],
  PAYROLL: ["payroll.view"],
  ATTENDANCE_INPUTS: ["operations.view"],
  LEAVE: ["leave.view"],
  SETTINGS: ["structure.view", "client.view"],
  AUDIT: ["audit.view"],
};

/** What every support session may do whatever the areas: land on the dashboard and see who it is signed in as. */
export const BASE_PERMISSIONS: Permission[] = ["dashboard.view", "self.view"];

/**
 * The role name a support session runs under in the company's context. It is deliberately NOT a real role: it is in no permission table, no role picker and no user record, so `can()` finds it
 * holds nothing, and every direct check in the code (`can(ctx.role, ...)`, `ctx.role === ...`) fails closed. Not the platform administrator's own role either: the code has direct checks on that role (hand
 * over the owner, the price book, the subscription switch) and a support session must inherit none of them. `canCtx` ignores the role altogether while a grant is on.
 */
export const supportCtxRole = "SUPPORT_SESSION";

export const MIN_REASON = 20;
export const DEFAULT_HOURS = 4;
export const MAX_HOURS = 24;

const isArea = (a: string): a is SupportArea => (SUPPORT_AREAS as readonly string[]).includes(a);

/** Every right a grant opens: its areas' view rights and the base. An unknown area opens nothing. */
export function grantPermissions(areas: readonly string[]): Set<Permission> {
  const out = new Set<Permission>(BASE_PERMISSIONS);
  for (const a of areas) if (isArea(a)) for (const p of AREA_PERMISSIONS[a]) out.add(p);
  return out;
}

/** The start and end of a grant: whole hours from 1 to 24, four by default. */
export function grantWindow(start: Date, hours: number = DEFAULT_HOURS): { startsAt: Date; endsAt: Date } {
  if (!Number.isInteger(hours)) throw new Error("A grant lasts a whole number of hours.");
  if (hours < 1 || hours > MAX_HOURS) throw new Error(`A grant lasts between 1 and ${MAX_HOURS} hours.`);
  return { startsAt: start, endsAt: new Date(start.getTime() + hours * 3600_000) };
}

/** Is the grant open at this moment? Active, started, not yet ended (the end itself is outside) and not closed. */
export function isLive(g: { status: string; startsAt: Date | null; endsAt: Date | null; closedAt: Date | null }, now: Date): boolean {
  if (g.status !== "ACTIVE" || g.closedAt || !g.startsAt || !g.endsAt) return false;
  return g.startsAt.getTime() <= now.getTime() && now.getTime() < g.endsAt.getTime();
}

/** What is wrong with a request, in words, or an empty list. */
export function requestProblems(r: { areas: readonly string[]; hours: number; reason: string }): string[] {
  const out: string[] = [];
  if (!r.areas.length) out.push("Choose at least one area.");
  else {
    const unknown = r.areas.filter((a) => !isArea(a));
    if (unknown.length) out.push(`${unknown[0]} is not a known area.`);
    else if (new Set(r.areas).size !== r.areas.length) out.push("An area is listed twice.");
  }
  if (!Number.isInteger(r.hours)) out.push("A grant lasts a whole number of hours.");
  else if (r.hours < 1 || r.hours > MAX_HOURS) out.push(`A grant lasts between 1 and ${MAX_HOURS} hours.`);
  if ((r.reason ?? "").trim().length < MIN_REASON) out.push(`Give a written reason of at least ${MIN_REASON} characters.`);
  return out;
}
