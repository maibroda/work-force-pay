import type { Role } from "@/lib/auth/permissions";

/**
 * Who a chapter is written for (plan docs/plans/user-manual.md, section 2). These are the eight audiences of the plan. A chapter names one or more of them, or "all" (general
 * chapters such as Getting started, which every signed-in person may read, a client's own people included).
 *
 * This decides what the Help Centre LISTS for you and what a client's person may OPEN. It grants nothing in the rest of the app: every page and action still checks its own permission.
 * tests/unit/help-access.test.ts pins this table to the rights in src/lib/auth/permissions.ts (whoever may calculate is a payroll officer, whoever may review is a checker, whoever
 * may approve is an approver), so a change of rights that this table does not follow fails the build.
 */
export const AUDIENCES = ["payroll_officer", "payroll_checker", "approver", "operations", "client", "auditor", "platform_admin", "administration"] as const;
export type Audience = (typeof AUDIENCES)[number];

export const AUDIENCE_LABELS: Record<Audience, string> = {
  payroll_officer: "Payroll officer (prepares the payroll)",
  payroll_checker: "Payroll checker (reviews it before it goes for approval)",
  approver: "Approver (finance or HR director)",
  operations: "Operations and site supervisors",
  client: "Client representative",
  auditor: "Auditor",
  platform_admin: "Platform administrator",
  administration: "Company administration, HR and employees",
};

const BY_ROLE: Record<Role, Audience[]> = {
  SUPER_ADMIN: ["platform_admin", "payroll_officer", "approver"],
  COMPANY_ADMIN: ["payroll_officer", "approver", "operations", "administration"],
  HR_ADMIN: ["approver", "administration"],
  HR_OFFICER: ["administration"],
  OPERATIONS: ["operations"],
  PAYROLL_ADMIN: ["payroll_officer", "payroll_checker"],
  FINANCE: ["approver", "payroll_checker"],
  AUDITOR: ["auditor"],
  SUPERVISOR: ["operations"],
  EMPLOYEE: ["administration"],
  CLIENT_APPROVER: ["client"],
  CLIENT_HR: ["client"],
  // the bureau's and the company's sales people have no chapter of their own in the first release: they read the general chapters
  BUSINESS_DEV: [],
  SALES_REP: [],
  SALES_MANAGER: [],
  ACCOUNT_MANAGER: [],
};

export function audiencesFor(role: Role): Audience[] {
  return [...(BY_ROLE[role] ?? [])];
}

/** A client's own people: they see the client chapters and the general ones, never a staff chapter. */
export function isClientRole(role: Role): boolean {
  return role === "CLIENT_APPROVER" || role === "CLIENT_HR";
}
