export type Role =
  | "SUPER_ADMIN"
  | "COMPANY_ADMIN"
  | "HR_ADMIN"
  /** A Delegated HR Officer: can do almost nothing until the Company Administrator grants one or more of four fixed HR functions (src/lib/hr-functions.ts). */
  | "HR_OFFICER"
  | "OPERATIONS"
  | "PAYROLL_ADMIN"
  | "FINANCE"
  | "AUDITOR"
  | "SUPERVISOR"
  | "EMPLOYEE"
  | "CLIENT_APPROVER"
  | "CLIENT_HR"
  | "BUSINESS_DEV"
  | "SALES_REP"
  | "SALES_MANAGER"
  | "ACCOUNT_MANAGER";

export const PERMISSIONS = [
  "dashboard.view",
  "employee.view",
  "employee.manage",
  "onboarding.manage", // upload, check again and discard a bulk onboarding workbook (clients, sites, salary structures and guards in one Excel file). The Payroll Administrator and the Company Administrator, never the platform's super administrator: the file holds salaries and personal details. It only checks and stores the file; nothing is posted by this right. Only has an effect while the company switches bulk onboarding on
  "onboarding.post", // post a CHECKED bulk onboarding workbook: make its clients, contracts, sites, quota and salary structures (as drafts). Never the person who uploaded that workbook (checked on the server), and the person must also hold the rights of what is made (client.manage and structure.manage). The Payroll Administrator and the Company Administrator, never the platform's super administrator. Only has an effect while the company's bulk onboarding switch is on.
  "employee.sensitive", // bank / tax / pension details
  "hr.view", // documents, training/certifications, disciplinary records, onboarding/exit
  "hr.manage", // record documents/training, raise disciplinary actions, run onboarding/exit checklists
  "hr.approve", // sign off disciplinary actions, exits, requisitions and job offers (maker/checker)
  "hr.configure", // edit the HR & lifecycle policy and the onboarding / exit checklist templates
  "discipline.view", // see misconduct cases and sanctions (needs hr.view as well: a misconduct case or sanction needs BOTH, so this only ever narrows access)
  "discipline.manage", // open and work misconduct cases, raise sanctions, and sign them off with hr.approve (needs hr.manage as well; a commendation needs only hr.manage)
  "document.view", // see the register of an employee's documents and open the non-sensitive files (identification and medical files also need document.sensitive)
  "document.manage", // upload, replace and archive an employee's documents; never delete
  "document.sensitive", // open identification and medical files, and see them in the register
  "document.configure", // add, rename and switch off the company's document types
  "document.approve", // take a submitted document for review and approve or reject it (never the person who uploaded or submitted it); needs document.manage and document.view too
  "relations.raise", // raise your own grievance or confidential concern (self-service)
  "enquiry.raise", // ask HR a question, reply on it and close it (self-service): only ever your own enquiries
  "enquiry.respond", // read and answer employees' enquiries to HR (every read logged), close them, and move one into an Employee relations case: the HR administrator ONLY, withheld from the administrators below, finance, managers and the auditor
  "settlement.manage", // prepare end-of-service settlements (compute, add manual lines, submit)
  "settlement.approve", // approve and release settlements into payroll (never the preparer)
  "client.view",
  "client.manage",
  "structure.view",
  "structure.manage",
  "override.manage",
  "operations.view",
  "operations.manage",
  "attendance.record",
  "attendance.approve", // approve a day of attendance, or withdraw an approval: the Operations role and the Company Administrator (so a company with one Operations user is not stuck; the founder's decision of 2026-12-04), never the platform's super administrator, and never the person who recorded or last corrected that day (the service checks). Only has an effect once the company switches attendance approval on
  "movement.approve",
  "payroll.view",
  "payroll.run",
  "payroll.inputs", // overtime / arrears / deductions entry
  "payroll.inputs.approve",
  "payroll.approve",
  "payroll.issue", // release an approved payroll's payslips and register to employees and the client (the Issue step); separate from approving. Payroll Administrator and Company Administrator; not Finance, not the platform administrator
  "payroll.lock",
  "payroll.override", // finance override of critical validation issues
  "payroll.review", // checks a calculated payroll before it is submitted; never the preparer. Payroll Administrator and Finance only: NOT administrators
  "payroll.review.setting", // platform administrator only: whether a company must review its payrolls (a company administrator cannot switch it off)
  "payment.manage",
  "payroll.reconcile", // certifies a payroll's reconciliation: before payment, and after it (the tie-out). Finance and the company administrator; never the payroll officer who prepares, never platform staff
  "reports.view",
  "analytics.view",
  "metric.target.manage", // set a target for an analytics metric (recruitment time to fill, time to hire, cost per hire, offer acceptance rate): the HR administrator and the company administrators (HR analytics A4). A target is a number to compare with; it changes no record
  "hr.investment.manage", // record HR spending (benefit costs) and manage HR initiatives (HR analytics A6): the HR administrator and the company administrators. It records figures and moves no money
  "settings.manage",
  "users.manage",
  "payroll.exception.request", // the Tenant Owner asks for approval authority over ONE payroll run in a company with exactly one payroll user (sole-operator exception). Company Administrator only: not the platform administrator
  "reconciliation.waiver", // asks for, approves or rejects a reconciliation waiver and resolves a critical finding, always with a different person from whoever asked or raised it. Company Administrator, Finance and Payroll Administrator: NOT the platform administrator
  "payroll.controls.report", // reads the owner's payroll controls report: who can run payroll, the Tenant Owner, sole-operator exceptions and their reviews, waivers, critical findings. Company Administrator and Auditor only: NOT the people the report is about (payroll, finance, HR) and NOT the platform administrator
  "support.access.request", // asks to look at ONE company's records, read only, in named areas, for 1 to 24 hours (break-glass, P3): the platform administrator ONLY
  "support.access.manage", // authorises, declines or revokes a support person's request and sees where they looked: the Company Administrator ONLY (never the platform administrator)
  "reconciliation.finding.raise", // raises a critical finding on a payroll (suspected fraud, duplicate payment...), which blocks its waiver and its tie-out until resolved. Raising only ever blocks
  "tenant.owner.manage", // designate, transfer or revoke the company's Tenant Owner (Company Administrator and the platform administrator); the owner right itself grants no payroll permission
  "audit.view",
  "self.view",
  "self.security", // change own password, manage own 2FA, sign out of other sessions
  "leave.view", // see leave requests & balances (supervisors: their own guards only)
  "leave.apply", // apply for own annual leave
  "leave.approve", // approve / reject leave (supervisors: their own guards only)
  "leave.manage", // apply on behalf, edit the leave policy
  "gl.view",
  "gl.manage", // chart of accounts, payroll-head mapping, manual GL posting
  "inventory.view", // see uniform & kit stock, and what each employee holds
  "inventory.manage", // receive, adjust, issue and take back stock; maintain kit packs
  "loan.manage", // request staff loans & advances, schedule repayments, record cash repayments
  "loan.approve", // approve / reject loans and write off bad debt (never the requester)
  "appraisal.view", // see every appraisal and cycle
  "appraisal.manage", // launch and close cycles, assign reviewers, edit the criteria
  "appraisal.review", // rate the staff you're assigned to review
  "appraisal.approve", // sign off a submitted appraisal (never its reviewer)
  "feedback.give", // write feedback about your own direct reports (HR: about anyone); read the feedback you gave and your team's
  "feedback.manage", // read everyone's feedback and void an entry made in error (with a reason)
  "welfare.manage", // read and work welfare support cases and see the welfare counts: the HR administrator ONLY (withheld from the administrators below)
  "recognition.nominate", // nominate an employee for an award: HR about anyone, a manager about their own direct reports
  "career.propose", // propose that an employee moves to another role (category): HR about anyone, a manager about their own direct reports; a record of a decision only
  "training.request", // ask for a course for an employee and evaluate a course they attended: HR about anyone, a manager about their own direct reports
  "skills.assess", // assess an employee's skill level: HR about anyone, a manager about their own direct reports; a record, never a score that changes pay or an appraisal
  "retention.manage", // edit the retention schedule, record the legal adviser’s verification, and release a legal hold: the Company Administrator (and platform staff) ONLY, never the HR administrator
  "probation.view", // open My Workspace > Probation: waiting decisions for a designated decider, and the employee's own probation feedback and response; held by every staff role, so a decider can be designated from any of them
  "probation.recommend", // recommend confirm, extend or not confirm for an employee's probation: a manager about their own direct reports, HR where there is no reporting manager
  "probation.designate", // designate (and revoke) the people who make the final probation decision: the Company Administrator (and platform staff) ONLY, never the HR administrator
  "hr.officer.manage", // appoint a Delegated HR Officer and grant or revoke their functions: the Company Administrator (and platform staff) ONLY, never the HR administrator
  "survey.manage", // create, open and close an engagement survey, hide a comment, write the follow-up note: the HR administrator ONLY (withheld from the administrators below)
  "survey.assist", // run an assisted survey session for employees without a login: the HR administrator ONLY, never a supervisor
  "recruitment.assess", // set a requisition's scoring criteria and an interview's panel, close a panel's scoring, compare candidates, and read interview feedback and scorecards (every read logged): the HR administrator ONLY, withheld from the administrators below, finance and the auditor. A panel member scores through their seat on the panel, not through this right
  "succession.manage", // keep the succession list (critical roles and their successors): the HR administrator ONLY, withheld from the administrators below
  "pip.view", // see performance improvement plans (personal and sensitive: not part of hr.view)
  "pip.manage", // draft a plan, add its objectives, record reviews and propose its outcome; be named as a plan's owner
  "pip.approve", // start a plan and approve its outcome (never the person who drafted or owns it, nor who proposed the outcome)
  "employee.approve", // approve a change to an employee's bank, tax or pension details (never the requester)
  "payrate.approve", // approve a pay-affecting proposal: a personal monthly gross for an employee, or a contract's paid-days basis; and confirm the company's public holidays for a year (never the person who proposed it, never for yourself)
  "period.close", // soft-close an accounting period, and still post into a soft-closed one
  "period.approve", // close a soft-closed period (never the person who soft-closed it) and lock a closed one
  "period.reopen", // reopen a soft-closed or closed period, with a reason
  "journal.manage", // draft, edit and submit manual journals, and request a reversal
  "journal.approve", // approve and post manual journals, approve a reversal, never the person who prepared it
  "tax.manage", // set up tax codes and propose rates
  "tax.approve", // approve or turn down a proposed tax rate, never the person who proposed it
  "billing.rule.manage", // set up service types and propose billing rules and contract overrides
  "billing.rule.approve", // approve or turn down a billing rule, never the person who proposed it; assign a contract's service type
  "receipt.approve", // approve a refund of a client advance, never the person who asked for it
  "note.manage", // raise credit and debit notes against client invoices
  "note.approve", // approve or turn down a credit or debit note, never the person who raised it
  "invoice.approve", // approve (and so post) a submitted invoice draft, never whoever generated or submitted it
  "purchase.approve", // approve a purchase order, never its requester; approve a vendor bill that failed its match, never whoever recorded it
  "goods.receive", // record goods or services received against a purchase order, never the person who raised it
  "bureau.view", // work in the client organizations of your bureau that you have been given access to
  "bureau.manage", // onboard clients, set their terms, give staff access, and work in every client of the bureau
  "rules.manage", // put a statutory rule version forward for release to clients, publish a verified one, withdraw an unpublished one
  "rules.verify", // verify a proposed statutory rate: HR and Finance each, never the person who proposed it
  "minimumwage.setting.approve", // approve switching the statutory minimum wage requirement OFF for a company, when someone else asked: the Company Administrator by default (founder, 2026-12-14); never the platform administrator
  "payslip.distribute", // download a payroll's payslips as PDFs and email them to employees
  "portal.view", // the client portal: this month's dates and inputs, and payrolls awaiting or past the client's approval
  "portal.approve", // approve or refuse the client's payroll in the portal (the client's approver)
  "portal.query", // raise queries with the bureau, and follow them, in the portal
  "portal.download", // download the client's own payslips and payroll register from the portal
  "portal.changes", // ask the bureau to change an employee's bank, tax or pension details (the client's HR contact)
  "portal.inputs", // send the month's overtime, allowances, bonuses and deductions as a file, and follow what happened to it (the client's HR contact)
  "query.respond", // answer clients' queries and close them (bureau staff)
  "crm.view", // the bureau's sales pipeline, outreach log and referral partners (never payroll data)
  "sales.view", // the company's own sales module: accounts, contacts and leads (own records; with sales.view.all, everyone's)
  "sales.view.all", // see every sales record in the organization, not only your own, and reassign an owner
  "sales.manage", // add, change and void accounts, contacts and leads, and record consent
  "sales.configure", // switch the sales module on or off and choose how enquiries are handled
  "sales.privacy.manage", // answer data subject requests about a contact or lead (a copy, erasure), review leads past the retention period, and set it: the company administrator only
  "sales.case.manage", // open, answer, resolve and reopen a client's cases (sales people, Operations, the company administrator)
  "sales.handover.accept", // for Operations: accept (or return with a question) the handover of an accepted quote; only people also designated by the company administrator
  "crm.manage", // add and move leads, log outreach, keep referral partners, record commission paid, and make and send proposals
  "healthcheck.view", // read the health checks of prospects' payroll processes and download their one-page summaries (never payroll data)
  "healthcheck.manage", // carry out a health check: assess the controls, record findings, send it for review, review and issue it (never your own)
  "subscription.view", // see which plan and modules your company has, and the history of changes to them
  "subscription.request", // ask for a module your company does not have yet: the company administrator only (platform staff decide, so they do not hold it). A request changes nothing by itself.
  "subscription.manage", // change a company's plan, modules and limits: platform staff only (and a bureau for its own clients, by the bureau.manage rule in the service). Withheld from COMPANY_ADMIN below
  "pricebook.manage", // keep the software price book (what each module costs) and verify a version: platform staff only, and never the person who made it. Withheld from COMPANY_ADMIN below
  "blueprint.manage", // configure a prospect and quote it from the price book: platform staff and sales people in a bureau (the service also checks the organization is a bureau)
  "pricing.manage", // set the rate card (the bureau's costs, margin target, package prices and add-ons) and approve a proposal priced below the target margin
  "policy.view", // the register of the payroll policies and their legal reviews (legal governance, piece G1)
  "policy.grants.manage", // grant and revoke the right to record a legal review: the founder only
  "policy.founder.decide", // the founder's decision on a policy the adviser found in conflict: the founder only
  "policy.pack.generate", // generate and download the Legal Adviser Pack (a PDF and a workbook of the payroll policy register, for an external adviser): the founder and the company administrator only (legal governance, piece G6)
  "policy.findings.manage", // assign a compliance finding in a payroll and update its follow-up status: payroll, finance and the administrators (legal governance, piece G4)
  "policy.production.set", // mark a company as a production company, so the activation gate guards it (legal governance, piece G2): the founder only
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL = [...PERMISSIONS];
const READ_ALL: Permission[] = [
  "dashboard.view",
  "employee.view",
  "employee.sensitive",
  "hr.view",
  "client.view",
  "structure.view",
  "operations.view",
  "payroll.view",
  "reports.view",
  "analytics.view",
  "audit.view",
  "leave.view",
  "gl.view",
  "inventory.view",
  "appraisal.view",
  "self.security",
  "bureau.view",
];

/** Routine payroll transactions the Platform Administrator does not hold (decision D1, 2026-12-11): calculate, enter and approve inputs, approve, lock, override a validation issue, pay. */
export const PLATFORM_ADMIN_NO_PAYROLL: Permission[] = ["payroll.run", "payroll.inputs", "payroll.inputs.approve", "payroll.approve", "payroll.issue", "payroll.lock", "payroll.override", "payment.manage", "payroll.reconcile"];

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  // welfare cases are the most sensitive records we hold: the founder decided (2026-11-10) that ONLY the HR administrator reads them, so neither administrator role holds welfare.manage
  // The platform administrator is not a payroll user (founder decision D1, 2026-12-11): it holds no routine payroll transaction right, so it can never be a hidden extra approver.
  // Platform-level administration and read access stay; support access to a company's sensitive records is by an explicit, time-limited, audited grant (piece P3).
  SUPER_ADMIN: ALL.filter((p) => !PLATFORM_ADMIN_NO_PAYROLL.includes(p) && p !== "minimumwage.setting.approve" && p !== "support.access.manage" && p !== "payroll.review" && p !== "payroll.controls.report" && p !== "payroll.exception.request" && p !== "reconciliation.waiver" && p !== "subscription.request" && p !== "attendance.approve" && p !== "onboarding.manage" && p !== "onboarding.post" && p !== "welfare.manage" && p !== "succession.manage" && p !== "survey.manage" && p !== "survey.assist" && p !== "recruitment.assess" && p !== "enquiry.respond"),
  // a company's administrator holds everything EXCEPT changing its own subscription (otherwise any company could give itself every module) and the welfare right
  COMPANY_ADMIN: ALL.filter((p) => p !== "support.access.request" && p !== "payroll.review" && p !== "payroll.review.setting" && p !== "policy.grants.manage" && p !== "policy.founder.decide" && p !== "policy.production.set" && p !== "subscription.manage" && p !== "pricebook.manage" && p !== "welfare.manage" && p !== "succession.manage" && p !== "survey.manage" && p !== "survey.assist" && p !== "recruitment.assess" && p !== "enquiry.respond"),
  HR_ADMIN: [
    "metric.target.manage",
    "hr.investment.manage",
    "analytics.view", // HR analytics A6 (founder, 2026-12-03): the HR administrator could set metric targets (A4) but not open the pages where they are set
    "policy.view",
    "probation.view",
    "dashboard.view",
    "employee.view",
    "employee.manage",
    "employee.sensitive",
    "employee.approve",
    "hr.view",
    "hr.manage",
    "hr.approve",
    "hr.configure",
    "discipline.view",
    "discipline.manage",
    "document.view",
    "document.manage",
    "document.sensitive",
    "document.configure",
    "document.approve",
    "settlement.manage",
    "inventory.view",
    "inventory.manage",
    "loan.manage",
    "appraisal.view",
    "appraisal.manage",
    "appraisal.review",
    "appraisal.approve",
    "feedback.give",
    "feedback.manage",
    "welfare.manage",
    "recognition.nominate",
    "career.propose",
    "succession.manage",
    "survey.manage",
    "survey.assist",
    "recruitment.assess",
    "enquiry.respond",
    "training.request",
    "skills.assess",
    "probation.recommend",
    "pip.view",
    "pip.manage",
    "client.view",
    "structure.view",
    "override.manage",
    "operations.view",
    "payroll.view",
    "payroll.inputs",
    "reports.view",
    "audit.view",
    "leave.view",
    "leave.approve",
    "leave.manage",
    "self.security",
    "bureau.view",
    "rules.verify",
    "payslip.distribute",
    "query.respond",
  ],
  OPERATIONS: [
    "probation.view",
    "feedback.give", // about their own direct reports
    "recognition.nominate", // about their own direct reports
    "career.propose", // about their own direct reports
    "training.request", // about their own direct reports
    "skills.assess", // about their own direct reports
    "probation.recommend",
    "sales.view",
    "sales.view.all", // read-only: they see the sales records but change nothing
    "sales.handover.accept", // and, once designated, accept the handover of an accepted quote
    "sales.case.manage", // open and answer clients' cases
    "dashboard.view",
    "employee.view",
    "client.view",
    "client.manage",
    "structure.view",
    "operations.view",
    "operations.manage",
    "attendance.record",
    "attendance.approve",
    "movement.approve",
    "payroll.inputs",
    "reports.view",
    "leave.view",
    "inventory.view",
    "inventory.manage",
    "self.security",
  ],
  PAYROLL_ADMIN: [
    "payroll.issue",
    "onboarding.manage",
    "onboarding.post",
    "policy.view",
    "policy.findings.manage",
    "probation.view",
    "payrate.approve",
    "healthcheck.view",
    "healthcheck.manage",
    "dashboard.view",
    "employee.view",
    "employee.sensitive",
    "client.view",
    "structure.view",
    "structure.manage",
    "override.manage",
    "operations.view",
    "payroll.view",
    "payroll.run",
    "payroll.inputs",
    "payroll.inputs.approve",
    "payroll.review",
    "reconciliation.waiver",
    "reconciliation.finding.raise",
    "payment.manage",
    "settlement.manage",
    "loan.manage",
    "reports.view",
    "analytics.view",
    "audit.view",
    "leave.view",
    "gl.view",
    "inventory.view",
    "self.security",
    "bureau.view",
    "rules.manage",
    "payslip.distribute",
    "query.respond",
  ],
  FINANCE: [
    "policy.view",
    "policy.findings.manage",
    "probation.view",
    "sales.view",
    "sales.view.all", // read-only: they see the sales records but change nothing
    ...READ_ALL,
    "healthcheck.view",
    "healthcheck.manage",
    "payroll.inputs.approve",
    "payroll.approve",
    "payroll.lock",
    "payroll.override",
    "payroll.review",
    "reconciliation.waiver",
    "reconciliation.finding.raise",
    "payment.manage",
    "payroll.reconcile",
    "settlement.approve",
    "loan.approve",
    "employee.approve",
    "gl.manage",
    "period.close",
    "journal.manage",
    "tax.manage",
    "tax.approve", // VAT is a Finance decision alone (founder, 2026-12-17): Finance may approve a tax rate, and a VAT rate even when Finance proposed it
    "billing.rule.manage",
    "note.manage",
    "goods.receive",
    "rules.verify",
    "payslip.distribute",
    "query.respond",
  ],
  AUDITOR: [...READ_ALL, "payroll.controls.report", "policy.view", "discipline.view", "document.view", "pip.view", "probation.view"], // audit needs the whole file, misconduct included
  SUPERVISOR: [
    "probation.view",
    "dashboard.view",
    "operations.view",
    "attendance.record",
    "self.view",
    "self.security",
    "leave.view",
    "leave.approve",
    "leave.apply",
    "relations.raise",
    "enquiry.raise",
    "appraisal.review",
    "feedback.give",
    "recognition.nominate",
    "career.propose",
    "training.request",
    "skills.assess",
    "probation.recommend",
  ],
  EMPLOYEE: ["self.view", "self.security", "leave.apply", "relations.raise", "enquiry.raise", "probation.view"],
  // nothing in HR until a function is granted (see canCtx in src/lib/hr-functions.ts)
  HR_OFFICER: ["self.view", "self.security", "probation.view"],
  // the bureau's sales person sees the CRM and nothing else: no payroll, employee, client or finance data
  BUSINESS_DEV: ["blueprint.manage", "crm.view", "crm.manage", "sales.view", "sales.manage", "sales.case.manage", "healthcheck.view", "self.security"],
  // a company's own sales people see the sales module and nothing else: no bureau pipeline, payroll, employee, client or finance data. They differ only in WHICH records they see:
  // a rep and an account manager their own; a sales manager their own and those of the people in the teams they manage (src/server/services/sales/access.ts)
  SALES_REP: ["sales.view", "sales.manage", "sales.case.manage", "self.security"],
  SALES_MANAGER: ["sales.view", "sales.manage", "sales.case.manage", "self.security"],
  ACCOUNT_MANAGER: ["sales.view", "sales.manage", "sales.case.manage", "self.security"],
  // clients' own people see only their portal
  CLIENT_APPROVER: ["portal.view", "portal.approve", "portal.query", "portal.download", "self.security"],
  CLIENT_HR: ["portal.view", "portal.query", "portal.download", "portal.changes", "portal.inputs", "self.security"],
};

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export class ForbiddenError extends Error {
  constructor(permission: string) {
    super(`You do not have permission to perform this action (${permission}).`);
    this.name = "ForbiddenError";
  }
}
