/**
 * Parts of a chapter that are made from the app, never typed, so they cannot drift from it (plan docs/plans/user-manual.md, section 4). A chapter puts a marker on a line of its own,
 * such as {{payroll-roles}}, and reading the chapter replaces it with ordinary Markdown, so the page, the search, the PDF and the Word file all show the same thing.
 * Pure: no file or database access. It only DESCRIBES the permissions; it grants nothing.
 */
import { ROLE_PERMISSIONS, type Permission, type Role } from "../auth/permissions";

/** Plain names of the roles, as a reader would say them. Every role must have one. */
export const ROLE_NAMES: Record<Role, string> = {
  SUPER_ADMIN: "Platform Administrator",
  COMPANY_ADMIN: "Company Administrator",
  HR_ADMIN: "HR Administrator",
  HR_OFFICER: "Delegated HR Officer",
  OPERATIONS: "Operations",
  PAYROLL_ADMIN: "Payroll Administrator",
  FINANCE: "Finance",
  AUDITOR: "Auditor",
  SUPERVISOR: "Supervisor",
  EMPLOYEE: "Employee",
  CLIENT_APPROVER: "Client approver",
  CLIENT_HR: "Client HR contact",
  BUSINESS_DEV: "Business development",
  SALES_REP: "Sales representative",
  SALES_MANAGER: "Sales manager",
  ACCOUNT_MANAGER: "Account manager",
};

export const PAYROLL_RIGHTS: { permission: Permission; label: string }[] = [
  { permission: "payroll.view", label: "See payroll" },
  { permission: "payroll.inputs", label: "Enter overtime, deductions, earnings and arrears" },
  { permission: "payroll.inputs.approve", label: "Approve or reject those entries" },
  { permission: "payroll.run", label: "Prepare: calculate and submit a payroll" },
  { permission: "payroll.review", label: "Check a calculated payroll (review)" },
  { permission: "payroll.override", label: "Override a critical finding, with a reason" },
  { permission: "payroll.approve", label: "Approve a payroll, or return it" },
  { permission: "payroll.lock", label: "Lock a payroll" },
  { permission: "payroll.issue", label: "Issue the payslips" },
  { permission: "payment.manage", label: "Make payment batches and bank files" },
  { permission: "payroll.reconcile", label: "Certify the payroll against its payments" },
];

const rolesTable = (): string =>
  [
    "| What may be done | Roles that may do it |",
    "| --- | --- |",
    ...PAYROLL_RIGHTS.map(({ permission, label }) => {
      const holders = (Object.keys(ROLE_PERMISSIONS) as Role[]).filter((r) => ROLE_PERMISSIONS[r].includes(permission));
      return `| ${label} | ${holders.map((r) => ROLE_NAMES[r]).join(", ")} |`;
    }),
  ].join("\n");

const MARKERS: Record<string, () => string> = { "payroll-roles": rolesTable };

/** Replaces each {{name}} line with what it stands for. An unknown name is a mistake in the chapter and stops the build. */
export function expandGenerated(body: string, file: string): string {
  return body.replace(/^\{\{([a-z-]+)\}\}[ \t]*$/gm, (_all, name: string) => {
    if (!Object.hasOwn(MARKERS, name)) throw new Error(`${file}: there is nothing called {{${name}}} to put here`);
    return MARKERS[name]();
  });
}
