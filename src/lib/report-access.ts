import type { Permission } from "./auth/permissions";

/**
 * Which permission opens each report. Most reports need only `reports.view`; the ones that expose more
 * sensitive records need the permission that guards those records, so having `reports.view` alone never
 * reaches appraisals, guarantors or bank-change history by way of a download.
 */
const SPECIFIC: Record<string, Permission> = {
  audit: "audit.view",
  "hr-headcount": "hr.view",
  "training-compliance": "hr.view",
  "policy-acknowledgements": "hr.view",
  "appraisal-results": "appraisal.view",
  guarantors: "employee.sensitive",
  "records-completeness": "employee.sensitive",
  "detail-changes": "employee.sensitive",
  // hourly pay (docs/plans/hourly-payroll-assessment.md, phase 5): the three cost reports show pay, so they need the payroll right; the status report is hours only
  // the personnel earnings statement (phase E, E1) shows what each person was paid on each contract, so it needs the payroll right
  "personnel-earnings": "payroll.view",
  "hourly-summary": "payroll.view",
  "hourly-by-client": "payroll.view",
  "hourly-monthly": "payroll.view",
  // the compliance reports (legal governance, piece G6) show the payroll policy register, so they need the register's right, not the general reports right
  "policy-register": "policy.view",
  "policy-reviews": "policy.view",
  "policy-activations": "policy.view",
  "policy-findings": "policy.view",
  // the HR analytics downloads (piece A7) are the analytics pages' own figures, so they need the analytics right, not the general reports right
  "analytics-scorecard": "analytics.view",
  "analytics-executive": "analytics.view",
  "analytics-recruitment": "analytics.view",
  "analytics-productivity": "analytics.view",
  "analytics-hr-investment": "analytics.view",
};

export const reportPermission = (slug: string): Permission => SPECIFIC[slug] ?? "reports.view";
