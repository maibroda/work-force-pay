/**
 * Bulk onboarding workbook: THE ONE DEFINITION (docs/plans/bulk-onboarding.md). The template generator, the server-side validator and the importer all read this file, so they cannot
 * drift apart. Pure: no database, no framework. To add a column, add it to a sheet here and bump TEMPLATE_VERSION; the schema hash changes by itself and an old workbook is then refused.
 * Nothing here is a tax or pay rule: the lists are choices, and every rate comes from the application's effective-dated settings at posting time.
 */
import { createHash } from "node:crypto";
import { DEFAULT_BANKS } from "../bank-codes";
import { NIGERIA_STATES } from "../nigeria-states";

export const TEMPLATE_VERSION = "1.1.0";

export type ModuleKey = "hr" | "billing";
/** required: always. conditional: required when the rule says so. optional: may be blank. */
export type Need = "required" | "conditional" | "optional";
export type FieldType = "text" | "integer" | "money" | "percent" | "decimal" | "date" | "list" | "phone" | "nuban" | "email" | "digits" | "month" | "formula";

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  need: Need;
  /** The list this column offers (a drop-down). */
  list?: ListKey;
  /** For a column that offers the codes typed on another sheet. */
  codesFrom?: "clients" | "sites";
  width?: number;
  /** The rule in plain words: shown in the header note, the READ_ME and the error messages. */
  rule: string;
  /** Where the value goes when posted ("Table.field"). */
  target: string;
  /** Hidden unless this module is switched on. Payroll-only is the default. */
  module?: ModuleKey;
  /** An invented example (never a real person). */
  example: string;
  maxLength?: number;
  /** Part of the natural key (used to find an existing record when posting). */
  key_?: boolean;
}

export type ListKey =
  | "banks" | "states" | "grades" | "gender" | "marital" | "employmentType" | "guardStatus" | "paymentMethod" | "payFrequency" | "componentType" | "calcMethod" | "yesNo"
  | "relationship" | "proration" | "clientStatus" | "payrollGroups" | "paymentBatches" | "entryMode" | "shiftPatterns" | "overtimeRule" | "uniformSize";

export interface ListDef {
  /** The named range the drop-downs point to. */
  name: string;
  title: string;
  values: readonly string[];
  /** Filled from the company's own records when the template is made for them; the values here are only defaults. */
  tenant?: boolean;
  note?: string;
}

export const LISTS: Record<ListKey, ListDef> = {
  banks: { name: "L_BANKS", title: "Bank", values: DEFAULT_BANKS.map((b) => b.name), note: "CBN bank codes are in the next column." },
  states: { name: "L_STATES", title: "State", values: [...NIGERIA_STATES] },
  grades: { name: "L_GRADES", title: "Grade", values: ["Guard", "Senior Guard", "Supervisor", "Team Lead", "Driver"], tenant: true, note: "The company's own job categories." },
  gender: { name: "L_GENDER", title: "Gender", values: ["Male", "Female"] },
  marital: { name: "L_MARITAL", title: "Marital status", values: ["Single", "Married", "Divorced", "Widowed", "Separated"] },
  employmentType: { name: "L_EMPTYPE", title: "Employment type", values: ["Permanent", "Fixed-term contract", "Probation", "Casual"] },
  guardStatus: { name: "L_GUARDSTATUS", title: "Status", values: ["Active", "On leave", "Suspended", "Inactive", "Exited"] },
  paymentMethod: { name: "L_PAYMETHOD", title: "Payment method", values: ["Bank transfer"], note: "Only bank transfer produces a bank payment file." },
  payFrequency: { name: "L_PAYFREQ", title: "Pay frequency", values: ["Monthly"], note: "The payroll engine pays monthly only. Other frequencies are refused." },
  componentType: { name: "L_COMPTYPE", title: "Component type", values: ["Earning", "Deduction", "Employer cost", "Memo"] },
  calcMethod: { name: "L_CALC", title: "Calculation method", values: ["Fixed amount", "% of gross", "% of basic"] },
  yesNo: { name: "L_YESNO", title: "Yes / No", values: ["Yes", "No"] },
  relationship: { name: "L_REL", title: "Relationship", values: ["Spouse", "Parent", "Child", "Sibling", "Other relative", "Friend"] },
  proration: { name: "L_PRORATION", title: "Proration method", values: ["Calendar days", "30 days"], note: "'Working days' is not offered: the payroll engine does not have it." },
  clientStatus: { name: "L_CLIENTSTATUS", title: "Client status", values: ["Active", "Inactive", "Suspended", "Closed"] },
  payrollGroups: { name: "L_PAYROLLGROUP", title: "Payroll group", values: ["Group A"], tenant: true },
  paymentBatches: { name: "L_PAYBATCH", title: "Payment batch", values: ["Batch 1"], tenant: true },
  entryMode: { name: "L_ENTRYMODE", title: "Entry mode", values: ["Gross and % split", "Component amounts"] },
  shiftPatterns: { name: "L_SHIFT", title: "Shift pattern", values: ["Day", "Night", "Rotating"], tenant: true },
  overtimeRule: { name: "L_OVERTIME", title: "Overtime rule", values: ["Company rule"], note: "A different rule per client needs a payroll engine change, so only the company's rule is offered." },
  uniformSize: { name: "L_UNIFORM", title: "Uniform size", values: ["S", "M", "L", "XL", "XXL", "XXXL"] },
};

export const LIST_KEYS = Object.keys(LISTS) as ListKey[];

// ───────────────────────────── pay components (seed) ─────────────────────────────

export interface ComponentSeed {
  code: string;
  name: string;
  type: "Earning" | "Deduction" | "Employer cost" | "Memo";
  calc: "Fixed amount" | "% of gross" | "% of basic";
  taxable: boolean;
  pensionable: boolean;
  nhfBase: boolean;
  onPayslip: boolean;
  order: number;
}

/**
 * The components the workbook is made with. The salary structure sheet has one percentage column and one amount column for each earning here. Changing this list is a template
 * change (bump TEMPLATE_VERSION). Whether a component is taxable or pensionable is the company's choice recorded here; the rates themselves are never in this file.
 */
export const SEED_COMPONENTS: readonly ComponentSeed[] = [
  { code: "BASIC", name: "Basic", type: "Earning", calc: "% of gross", taxable: true, pensionable: true, nhfBase: true, onPayslip: true, order: 1 },
  { code: "HOUSING", name: "Housing", type: "Earning", calc: "% of gross", taxable: true, pensionable: true, nhfBase: false, onPayslip: true, order: 2 },
  { code: "TRANSPORT", name: "Transport", type: "Earning", calc: "% of gross", taxable: true, pensionable: true, nhfBase: false, onPayslip: true, order: 3 },
  { code: "UTILITY", name: "Utility", type: "Earning", calc: "% of gross", taxable: true, pensionable: false, nhfBase: false, onPayslip: true, order: 4 },
  { code: "MEAL", name: "Meal", type: "Earning", calc: "% of gross", taxable: true, pensionable: false, nhfBase: false, onPayslip: true, order: 5 },
  { code: "UNIFORM", name: "Uniform", type: "Earning", calc: "% of gross", taxable: true, pensionable: false, nhfBase: false, onPayslip: true, order: 6 },
  { code: "NIGHT", name: "Night Shift", type: "Earning", calc: "% of gross", taxable: true, pensionable: false, nhfBase: false, onPayslip: true, order: 7 },
  { code: "OVERTIME", name: "Overtime", type: "Earning", calc: "% of gross", taxable: true, pensionable: false, nhfBase: false, onPayslip: true, order: 8 },
  { code: "LEAVE", name: "Leave Allowance", type: "Earning", calc: "% of gross", taxable: true, pensionable: false, nhfBase: false, onPayslip: true, order: 9 },
];
/** The component that takes the rounding difference, so a split always adds up to the gross to the kobo. */
export const REMAINDER_COMPONENT = "BASIC";

// ───────────────────────────── sheets ─────────────────────────────

export type SheetKey = "CLIENTS" | "SITES_QUOTA" | "PAY_COMPONENTS" | "SALARY_STRUCTURE" | "GUARDS" | "OPENING_BALANCES" | "PERIOD_INPUTS";

export interface SheetDef {
  key: SheetKey;
  title: string;
  purpose: string;
  /** Input columns (the person types or picks these). */
  fields: FieldDef[];
  /** Posts nothing unless filled in. */
  optional?: boolean;
}

type Opt = Partial<Pick<FieldDef, "list" | "codesFrom" | "width" | "module" | "maxLength" | "key_">>;
const f = (key: string, label: string, type: FieldType, need: Need, rule: string, target: string, example: string, o: Opt = {}): FieldDef => ({ key, label, type, need, rule, target, example, ...o });

const clientFields = (): FieldDef[] => [
  f("client_code", "Client code", "text", "required", "Unique. Letters, digits and dashes.", "Client.code", "LBP", { key_: true, maxLength: 20, width: 14 }),
  f("client_name", "Client name", "text", "required", "The client's registered name.", "Client.name", "Lagoon Bank Plc", { maxLength: 120, width: 30 }),
  f("contract_ref", "Contract reference", "text", "required", "Unique contract number.", "Contract.contractNumber", "LBP-2026-001", { maxLength: 40, width: 18 }),
  f("contract_start", "Contract start", "date", "required", "The day the contract starts.", "Contract.startDate", "2026-01-01"),
  f("contract_end", "Contract end", "date", "optional", "Blank for an open-ended contract. Not before the start.", "Contract.endDate", "2026-12-31"),
  f("region", "Region", "text", "optional", "Used as the default region of this client's sites.", "Beat.region", "South West", { maxLength: 60 }),
  f("payroll_group", "Payroll group", "list", "optional", "A group the company already uses, or leave blank.", "PayrollGroup", "Group A", { list: "payrollGroups" }),
  f("payment_batch", "Payment batch", "list", "optional", "How this client's staff are grouped for bank payment.", "PaymentBatch", "Batch 1", { list: "paymentBatches" }),
  f("pay_frequency", "Pay frequency", "list", "required", "Monthly. The payroll engine pays monthly only.", "Company payroll setting", "Monthly", { list: "payFrequency" }),
  f("pay_day", "Pay day", "integer", "required", "Day of the month, 1 to 31. Must equal the company's pay day until a per-client pay day is supported.", "Company payroll setting", "28"),
  f("proration_method", "Proration method", "list", "required", "Calendar days or 30 days. Must equal the company setting.", "PayrollRule.prorationBasis", "Calendar days", { list: "proration" }),
  f("overtime_rule", "Overtime rule", "list", "required", "The company's rule. A different rule per client is not supported yet.", "PayrollRule", "Company rule", { list: "overtimeRule" }),
  f("status", "Status", "list", "required", "Active, Inactive, Suspended or Closed.", "Client.status", "Active", { list: "clientStatus" }),
  f("billing_contact", "Billing contact", "text", "optional", "Who receives the invoices.", "Client.contactPerson", "Ms Ada Example", { module: "billing", maxLength: 80 }),
  f("billing_email", "Billing email", "email", "optional", "An email address.", "Client.email", "billing@lagoonbank.example", { module: "billing", maxLength: 120 }),
  f("billing_cycle", "Billing cycle", "text", "optional", "For example Monthly.", "Contract.billingMethod", "Monthly", { module: "billing", maxLength: 30 }),
];

const siteFields = (): FieldDef[] => [
  f("client_code", "Client code", "list", "required", "A code from the CLIENTS sheet.", "Beat.clientId", "LBP", { codesFrom: "clients", key_: true }),
  f("site_code", "Site code", "text", "required", "Unique. The same site repeats on one row for each grade and shift.", "Beat.code", "LBP-HQ", { key_: true, maxLength: 30, width: 14 }),
  f("site_name", "Site name", "text", "required", "The post's name.", "Beat.name", "Head office, Marina", { maxLength: 120, width: 28 }),
  f("address", "Address", "text", "optional", "Street address.", "Beat.address", "1 Example Street, Lagos Island", { maxLength: 200, width: 30 }),
  f("state", "State", "list", "required", "One of the 36 states or FCT.", "Beat.state", "Lagos", { list: "states" }),
  f("lga", "LGA", "text", "optional", "Local government area.", "Beat.lga", "Lagos Island", { maxLength: 60 }),
  f("grade", "Grade", "list", "required", "A grade from the LISTS sheet.", "Quota.categoryId", "Guard", { list: "grades", key_: true }),
  f("shift", "Shift pattern", "list", "optional", "Day, Night or Rotating. Blank if the quota is not by shift.", "Quota.shift", "Day", { list: "shiftPatterns", key_: true }),
  f("quota", "Contracted headcount", "integer", "required", "The number of guards the contract pays for at this site, grade and shift. Over-quota is a warning, not an error.", "Quota.headcount", "4"),
  f("hours_per_week", "Hours per week", "decimal", "optional", "Contracted hours for one guard.", "Quota.hoursPerWeek", "72"),
  f("start_date", "Start date", "date", "optional", "The day the site starts.", "Beat.startDate", "2026-01-01"),
];

const componentFields = (): FieldDef[] => [
  f("component_code", "Component code", "text", "required", "Fixed by the template version.", "SalaryComponent.code", "BASIC", { key_: true }),
  f("component_name", "Component name", "text", "required", "Fixed by the template version.", "SalaryComponent.name", "Basic"),
  f("type", "Type", "list", "required", "Earning, Deduction, Employer cost or Memo.", "SalaryComponent", "Earning", { list: "componentType" }),
  f("calc_method", "Calculation method", "list", "required", "Kept for the record. The structure sheet splits by % of gross.", "SalaryComponent.calcType", "% of gross", { list: "calcMethod" }),
  f("taxable", "Taxable", "list", "required", "Yes or No.", "SalaryComponent.taxable", "Yes", { list: "yesNo" }),
  f("pensionable", "Pensionable", "list", "required", "Yes or No.", "SalaryComponent.pensionable", "No", { list: "yesNo" }),
  f("nhf_base", "NHF base", "list", "required", "Yes if NHF is worked out on this component.", "SalaryComponent (NHF base)", "No", { list: "yesNo" }),
  f("on_payslip", "On payslip", "list", "required", "Yes to show it on the payslip.", "SalaryComponent (display)", "Yes", { list: "yesNo" }),
  f("display_order", "Display order", "integer", "required", "1 is first.", "SalaryComponent.sortOrder", "1"),
];

/** The salary structure sheet: two entry modes in one sheet. The percentage and amount columns come from the components. */
const structureFields = (components: readonly ComponentSeed[]): FieldDef[] => {
  const earn = components.filter((c) => c.type === "Earning");
  return [
    f("client_code", "Client code", "list", "required", "A code from the CLIENTS sheet.", "SalaryStructure.clientId", "LBP", { codesFrom: "clients", key_: true }),
    f("grade", "Grade", "list", "required", "A grade from the LISTS sheet.", "SalaryStructure.categoryId", "Guard", { list: "grades", key_: true }),
    f("site_code", "Site code", "list", "optional", "Only when this structure is for one site.", "SalaryStructure (site)", "", { codesFrom: "sites", key_: true }),
    f("effective_from", "Effective from", "date", "required", "A change of contract or minimum wage is a NEW row with a new date, never an overwrite.", "SalaryStructure.effectiveFrom", "2026-01-01", { key_: true }),
    f("effective_to", "Effective to", "date", "optional", "Blank for no end. Not before the start. Rows for the same client, grade and site must not overlap.", "SalaryStructure.effectiveTo", ""),
    f("entry_mode", "Entry mode", "list", "required", "Gross and % split: fill the gross and the percentages. Component amounts: fill the amounts; the gross is their sum.", "SalaryStructure.calculationMethod", "Gross and % split", { list: "entryMode" }),
    f("gross_monthly", "Gross monthly (NGN)", "money", "conditional", "Required in the first mode. Naira to the kobo.", "Standard gross for the client and grade", "150000.00"),
    ...earn.map((c) => f(`pct_${c.code}`, `${c.name} %`, "percent", "conditional", "First mode: the percentages must total 100.", `SalaryComponent.percentage (${c.code})`, "", { width: 9 })),
    ...earn.map((c) => f(`amt_${c.code}`, `${c.name} amount`, "money", "conditional", "Second mode: the amount in Naira.", `SalaryComponent.fixedAmount (${c.code})`, "", { width: 12 })),
    f("ot_multiplier", "Overtime multiplier", "decimal", "optional", "For example 1.5 for time and a half. Blank uses the company's rule.", "Structure overtime", "1.5"),
    f("ot_multiplier_holiday", "Rest-day / holiday overtime multiplier", "decimal", "optional", "For example 2.", "Structure overtime", "2"),
    f("night_rate", "Night shift rate (NGN per night)", "money", "optional", "Paid for each night worked. Blank for none.", "Structure night rate", ""),
    f("holiday_multiplier", "Public holiday multiplier", "decimal", "optional", "Blank for none.", "Structure holiday rate", ""),
    f("billing_rate", "Client billing rate per guard (NGN)", "money", "optional", "Used only for margin analysis when the billing module is on.", "ContractRate.agreedRate", "", { module: "billing" }),
  ];
};

const guardFields = (): FieldDef[] => [
  f("staff_no", "Staff number", "text", "required", "Unique in the company.", "Employee.employeeNumber", "EMP-0001", { key_: true, maxLength: 30, width: 14 }),
  f("surname", "Surname", "text", "required", "As on the ID.", "Employee.lastName", "Adeyemi", { maxLength: 60 }),
  f("first_name", "First name", "text", "required", "As on the ID.", "Employee.firstName", "Tunde", { maxLength: 60 }),
  f("other_names", "Other names", "text", "optional", "", "Employee.middleName", "", { maxLength: 60 }),
  f("gender", "Gender", "list", "required", "Male or Female.", "Employee.gender", "Male", { list: "gender" }),
  f("dob", "Date of birth", "date", "required", "Age 18 to 65 on the deployment date.", "Employee.dateOfBirth", "1990-05-14"),
  f("marital_status", "Marital status", "list", "optional", "", "Employee (marital status)", "Single", { list: "marital", module: "hr" }),
  f("phone", "Phone", "phone", "required", "11 digits starting 0, or +234 and 10 digits.", "Employee.phone", "08030000001"),
  f("email", "Email", "email", "optional", "", "Employee.email", "", { module: "hr", maxLength: 120 }),
  f("address", "Residential address", "text", "optional", "", "Employee.address", "", { module: "hr", maxLength: 200, width: 30 }),
  f("state_of_residence", "State of residence", "list", "required", "PAYE is due to the state of residence.", "Employee.stateOfResidence", "Lagos", { list: "states" }),
  f("state_of_origin", "State of origin", "list", "optional", "", "Employee (state of origin)", "Oyo", { list: "states", module: "hr" }),
  f("lga", "LGA", "text", "optional", "", "Employee (LGA)", "", { module: "hr", maxLength: 60 }),
  f("nin", "NIN", "digits", "conditional", "11 digits. Kept only in the encrypted staged file until field encryption (D8) is decided.", "Employee (NIN)", "00000000001", { maxLength: 11 }),
  f("employment_date", "Employment date", "date", "required", "The date the person joined the company. Not in the future.", "Employee.employmentDate", "2025-02-03"),
  f("employment_type", "Employment type", "list", "required", "Choose from the list.", "Employee (employment type)", "Permanent", { list: "employmentType" }),
  f("status", "Status", "list", "required", "Choose from the list.", "Employee.status", "Active", { list: "guardStatus" }),
  f("client_code", "Client code", "list", "required", "A code from the CLIENTS sheet.", "Deployment.clientId", "LBP", { codesFrom: "clients" }),
  f("site_code", "Site code", "list", "required", "A code from the SITES_QUOTA sheet, belonging to the same client.", "Deployment.beatId", "LBP-HQ", { codesFrom: "sites" }),
  f("grade", "Grade", "list", "required", "Choose from the list. It must have a salary structure for the client.", "Employee.categoryId", "Guard", { list: "grades" }),
  f("shift", "Shift", "list", "optional", "", "Deployment.shift", "Day", { list: "shiftPatterns" }),
  f("deployment_date", "Deployment date", "date", "required", "On or after the employment date.", "Deployment.startDate", "2025-02-03"),
  f("exit_date", "Exit date", "date", "optional", "Blank unless the guard has left.", "Employee.exitDate", ""),
  f("bank_name", "Bank name", "list", "conditional", "Needed to pay by bank transfer.", "Employee.bankName", "GTBank", { list: "banks" }),
  f("account_no", "Account number (NUBAN)", "nuban", "conditional", "Exactly 10 digits.", "Employee.accountNumber", "0100000001", { maxLength: 10 }),
  f("account_name", "Account name", "text", "conditional", "As the bank holds it.", "Employee.accountName", "ADEYEMI TUNDE", { maxLength: 80, width: 24 }),
  f("pfa", "PFA name", "text", "conditional", "The pension fund administrator.", "Employee.pfa", "Example Pension Managers", { maxLength: 80, width: 24 }),
  f("rsa_pin", "RSA PIN", "text", "conditional", "The retirement savings account PIN.", "Employee.pensionPin", "PEN000000000001", { maxLength: 20 }),
  f("nhf_no", "NHF number", "text", "optional", "", "Employee (NHF number)", "", { maxLength: 30 }),
  f("tin", "TIN", "text", "optional", "Tax identification number.", "Employee.taxId", "", { maxLength: 20 }),
  f("nok_name", "Next of kin name", "text", "optional", "", "EmployeeContact.fullName", "Bisi Adeyemi", { module: "hr", maxLength: 80 }),
  f("nok_relationship", "Next of kin relationship", "list", "optional", "", "EmployeeContact.relationship", "Spouse", { list: "relationship", module: "hr" }),
  f("nok_phone", "Next of kin phone", "phone", "optional", "", "EmployeeContact.phone", "08030000002", { module: "hr" }),
  f("guarantor_name", "Guarantor name", "text", "optional", "", "EmployeeGuarantor.fullName", "", { module: "hr", maxLength: 80 }),
  f("guarantor_phone", "Guarantor phone", "phone", "optional", "", "EmployeeGuarantor.phone", "", { module: "hr" }),
  f("uniform_size", "Uniform size", "list", "optional", "", "Employee (uniform size)", "M", { list: "uniformSize", module: "hr" }),
  f("gross_override", "Gross override (NGN)", "money", "optional", "Blank uses the structure. When filled it becomes a pending pay proposal that someone else must approve.", "EmployeePayRate.monthlyGross", ""),
  f("override_reason", "Override reason", "text", "conditional", "Required when a gross override is filled.", "EmployeePayRate.reason", "", { maxLength: 200, width: 28 }),
  f("override_valid_to", "Override valid to", "date", "conditional", "The last day the gross override applies. Required when a gross override is filled; after this day the system stops using it, and it never becomes permanent.", "EmployeePayRate.effectiveTo", "", { width: 16 }),
  f("payroll_group", "Payroll group (override)", "list", "optional", "Blank uses the client's group.", "PayrollGroup", "", { list: "payrollGroups" }),
  f("payment_batch", "Payment batch (override)", "list", "optional", "Blank uses the client's batch.", "PaymentBatch", "", { list: "paymentBatches" }),
];

const openingFields = (): FieldDef[] => [
  f("staff_no", "Staff number", "text", "required", "A staff number on the GUARDS sheet or already in the system.", "Employee.employeeNumber", "EMP-0001", { key_: true }),
  f("ytd_gross", "YTD gross (NGN)", "money", "required", "Gross pay already paid this tax year, before this system.", "OpeningBalance.ytdGross", "0.00"),
  f("ytd_paye", "YTD PAYE (NGN)", "money", "required", "PAYE already deducted this tax year.", "OpeningBalance.ytdPaye", "0.00"),
  f("ytd_pension", "YTD employee pension (NGN)", "money", "required", "Employee pension already deducted this tax year.", "OpeningBalance.ytdPension", "0.00"),
  f("loan_balance", "Loan balance (NGN)", "money", "optional", "What the guard still owes on loans.", "OpeningBalance.loanBalance", "0.00"),
  f("advance_balance", "Advance balance (NGN)", "money", "optional", "What the guard still owes on advances.", "OpeningBalance.advanceBalance", "0.00"),
  f("last_month", "Last month processed", "month", "required", "Year and month, for example 2026-06.", "OpeningBalance.lastMonth", "2026-06"),
];

const periodFields = (): FieldDef[] => [
  f("staff_no", "Staff number", "text", "required", "A staff number on the GUARDS sheet or already in the system.", "Employee.employeeNumber", "EMP-0001", { key_: true }),
  f("pay_period", "Pay period", "month", "required", "Year and month, for example 2026-07.", "PayrollPeriod", "2026-07", { key_: true }),
  f("days_worked", "Days worked", "decimal", "optional", "", "WorkRegister (days)", "26"),
  f("days_absent", "Days absent", "decimal", "optional", "", "WorkRegister (absent days)", "0"),
  f("overtime_hours", "Overtime hours", "decimal", "optional", "", "Overtime.hours", "0"),
  f("one_off_earnings", "One-off earnings (NGN)", "money", "optional", "A bonus or other payment for this month only.", "OtherEarning.amount", "0.00"),
  f("loan_deduction", "Loan deduction (NGN)", "money", "optional", "", "Deduction.amount", "0.00"),
  f("advance_deduction", "Advance deduction (NGN)", "money", "optional", "", "Deduction.amount", "0.00"),
  f("fines", "Fines (NGN)", "money", "optional", "", "Deduction.amount", "0.00"),
  f("arrears", "Arrears (NGN)", "money", "optional", "Pay owed from an earlier month.", "Arrears.amount", "0.00"),
  f("note", "Note", "text", "optional", "", "(kept with the input)", "", { maxLength: 200, width: 30 }),
];

export function sheetDefs(components: readonly ComponentSeed[] = SEED_COMPONENTS): SheetDef[] {
  return [
    { key: "CLIENTS", title: "Clients", purpose: "One row per client and its contract.", fields: clientFields() },
    { key: "SITES_QUOTA", title: "Sites and quota", purpose: "One row per client site, grade and shift, with the headcount the contract pays for.", fields: siteFields() },
    { key: "PAY_COMPONENTS", title: "Pay components", purpose: "The pay components. The list is fixed by the template version; you may change the flags.", fields: componentFields() },
    { key: "SALARY_STRUCTURE", title: "Salary structure", purpose: "One row per client, grade (and site) and effective date.", fields: structureFields(components) },
    { key: "GUARDS", title: "Guards", purpose: "One row per guard.", fields: guardFields() },
    { key: "OPENING_BALANCES", title: "Opening balances", purpose: "Only for a mid-year move from another system.", fields: openingFields(), optional: true },
    { key: "PERIOD_INPUTS", title: "Period inputs", purpose: "Only for the first pay period(s), if the inputs are already known.", fields: periodFields(), optional: true },
  ];
}

export const SHEET_ORDER = ["READ_ME", "LISTS", "CLIENTS", "SITES_QUOTA", "PAY_COMPONENTS", "SALARY_STRUCTURE", "GUARDS", "OPENING_BALANCES", "PERIOD_INPUTS", "VALIDATION_SUMMARY", "SAMPLE_DATA", "META"] as const;

/** The fields of one sheet that a workbook with the given modules switched on carries (payroll-only hides the rest, so the headers are always the same in the file). */
export const isVisible = (field: FieldDef, modules: readonly ModuleKey[]) => !field.module || modules.includes(field.module);

/** A fingerprint of the structure of the workbook: sheets, columns, types, needs, lists, components and version. Changing any of them changes it, and an old workbook is refused. */
export function schemaHash(components: readonly ComponentSeed[] = SEED_COMPONENTS): string {
  const shape = {
    version: TEMPLATE_VERSION,
    sheets: sheetDefs(components).map((s) => ({ key: s.key, fields: s.fields.map((x) => [x.key, x.label, x.type, x.need, x.list ?? null, x.codesFrom ?? null, x.module ?? null]) })),
    lists: LIST_KEYS.map((k) => [k, LISTS[k].name, LISTS[k].tenant ? null : LISTS[k].values]),
    components: components.map((c) => [c.code, c.type]),
  };
  return createHash("sha256").update(JSON.stringify(shape)).digest("hex");
}
