/**
 * A clearly fictional example for the bulk onboarding workbook: two clients with different salary structures, sites with quotas (one site is over quota on purpose, to show the warning),
 * and fourteen guards. Invented names, numbers and clients only; every number below is made up (docs/plans/bulk-onboarding.md). Used by the sample workbook and by the tests.
 */
import { SEED_COMPONENTS, type SheetKey } from "./schema";

export type SampleRow = Record<string, string | number>;
export type SampleData = Record<SheetKey, SampleRow[]>;

export const SAMPLE_LISTS = { payrollGroups: ["Group A", "Group B"], paymentBatches: ["Batch 1", "Batch 2"] } as const;

const clients: SampleRow[] = [
  { client_code: "LBP", client_name: "Lagoon Bank Plc", contract_ref: "LBP-2026-001", contract_start: "2026-01-01", contract_end: "2026-12-31", region: "South West", payroll_group: "Group A", payment_batch: "Batch 1", pay_frequency: "Monthly", pay_day: 28, proration_method: "Calendar days", overtime_rule: "Company rule", status: "Active", billing_contact: "Ms Ada Example", billing_email: "billing@lagoonbank.example", billing_cycle: "Monthly" },
  { client_code: "HEL", client_name: "Harbour Estates Ltd", contract_ref: "HEL-2026-004", contract_start: "2026-03-01", contract_end: "", region: "South South", payroll_group: "Group B", payment_batch: "Batch 2", pay_frequency: "Monthly", pay_day: 28, proration_method: "Calendar days", overtime_rule: "Company rule", status: "Active", billing_contact: "Mr Ben Example", billing_email: "accounts@harbourestates.example", billing_cycle: "Monthly" },
];

const site = (client_code: string, site_code: string, site_name: string, state: string, lga: string, grade: string, shift: string, quota: number, hours: number, start: string): SampleRow => ({
  client_code, site_code, site_name, address: `${site_name}, ${lga}`, state, lga, grade, shift, quota, hours_per_week: hours, start_date: start,
});
const sites: SampleRow[] = [
  site("LBP", "LBP-HQ", "Head office, Marina", "Lagos", "Lagos Island", "Guard", "Day", 4, 72, "2026-01-01"),
  site("LBP", "LBP-HQ", "Head office, Marina", "Lagos", "Lagos Island", "Supervisor", "Day", 1, 60, "2026-01-01"),
  site("LBP", "LBP-IKJ", "Ikeja branch", "Lagos", "Ikeja", "Guard", "Day", 2, 72, "2026-01-01"), // three are posted: one over quota
  site("HEL", "HEL-ESTATE", "Harbour Estate gate", "Rivers", "Port Harcourt", "Guard", "Day", 3, 72, "2026-03-01"),
  site("HEL", "HEL-ESTATE", "Harbour Estate gate", "Rivers", "Port Harcourt", "Guard", "Night", 2, 72, "2026-03-01"),
  site("HEL", "HEL-ESTATE", "Harbour Estate gate", "Rivers", "Port Harcourt", "Team Lead", "Day", 1, 60, "2026-03-01"),
];

const components: SampleRow[] = SEED_COMPONENTS.map((c) => ({
  component_code: c.code, component_name: c.name, type: c.type, calc_method: c.calc, taxable: c.taxable ? "Yes" : "No", pensionable: c.pensionable ? "Yes" : "No", nhf_base: c.nhfBase ? "Yes" : "No", on_payslip: c.onPayslip ? "Yes" : "No", display_order: c.order,
}));

const split = (gross: number, pct: Record<string, number>, extra: SampleRow = {}): SampleRow => ({
  entry_mode: "Gross and % split", gross_monthly: gross, ...Object.fromEntries(Object.entries(pct).map(([k, v]) => [`pct_${k}`, v])), ot_multiplier: 1.5, ot_multiplier_holiday: 2, ...extra,
});
const A = { BASIC: 40, HOUSING: 20, TRANSPORT: 15, UTILITY: 10, MEAL: 5, UNIFORM: 0, NIGHT: 0, OVERTIME: 0, LEAVE: 10 }; // totals 100
const B = { BASIC: 35, HOUSING: 20, TRANSPORT: 15, UTILITY: 10, MEAL: 10, UNIFORM: 5, NIGHT: 0, OVERTIME: 0, LEAVE: 5 }; // totals 100
const structures: SampleRow[] = [
  { client_code: "LBP", grade: "Guard", site_code: "", effective_from: "2026-01-01", effective_to: "2026-06-30", ...split(150000, A, { billing_rate: 210000 }) },
  { client_code: "LBP", grade: "Guard", site_code: "", effective_from: "2026-07-01", effective_to: "", ...split(165000, A, { billing_rate: 230000 }) }, // a later version: nothing is overwritten
  { client_code: "LBP", grade: "Supervisor", site_code: "", effective_from: "2026-01-01", effective_to: "", ...split(220000, A, { billing_rate: 300000 }) },
  { client_code: "HEL", grade: "Guard", site_code: "", effective_from: "2026-03-01", effective_to: "", ...split(120000, B, { night_rate: 2000, billing_rate: 170000 }) },
  { client_code: "HEL", grade: "Team Lead", site_code: "", effective_from: "2026-03-01", effective_to: "", entry_mode: "Component amounts", amt_BASIC: 60000, amt_HOUSING: 30000, amt_TRANSPORT: 20000, amt_UTILITY: 10000, amt_MEAL: 10000, ot_multiplier: 1.5, billing_rate: 190000 },
];

const NAMES: Array<[string, string]> = [
  ["Adeyemi", "Tunde"], ["Okafor", "Chinedu"], ["Bello", "Musa"], ["Eze", "Ngozi"], ["Danjuma", "Ibrahim"], ["Okoro", "Emeka"], ["Balogun", "Yemi"],
  ["Nwosu", "Chika"], ["Ibrahim", "Aisha"], ["Afolabi", "Segun"], ["Udo", "Ifeanyi"], ["Lawal", "Kemi"], ["Obi", "Uche"], ["Salami", "Dayo"],
];
// client, site, grade, shift, state of residence
const SPOTS: Array<[string, string, string, string, string]> = [
  ["LBP", "LBP-HQ", "Guard", "Day", "Lagos"], ["LBP", "LBP-HQ", "Guard", "Day", "Lagos"], ["LBP", "LBP-HQ", "Guard", "Day", "Lagos"], ["LBP", "LBP-HQ", "Guard", "Day", "Lagos"], ["LBP", "LBP-HQ", "Supervisor", "Day", "Lagos"],
  ["LBP", "LBP-IKJ", "Guard", "Day", "Lagos"], ["LBP", "LBP-IKJ", "Guard", "Day", "Lagos"], ["LBP", "LBP-IKJ", "Guard", "Day", "Ogun"],
  ["HEL", "HEL-ESTATE", "Guard", "Day", "Rivers"], ["HEL", "HEL-ESTATE", "Guard", "Day", "Rivers"], ["HEL", "HEL-ESTATE", "Guard", "Day", "Rivers"],
  ["HEL", "HEL-ESTATE", "Guard", "Night", "Rivers"], ["HEL", "HEL-ESTATE", "Guard", "Night", "Rivers"], ["HEL", "HEL-ESTATE", "Team Lead", "Day", "Rivers"],
];
const n = (i: number, width: number) => String(i).padStart(width, "0");
const guards: SampleRow[] = SPOTS.map(([client, siteCode, grade, shift, state], i) => ({
  staff_no: `EMP-${n(i + 1, 4)}`, surname: NAMES[i][0], first_name: NAMES[i][1], other_names: "", gender: i % 3 === 0 ? "Female" : "Male", dob: `${1985 + (i % 10)}-0${(i % 9) + 1}-1${i % 9}`,
  marital_status: i % 2 ? "Married" : "Single", phone: `0803000${n(i + 1, 4)}`, email: "", address: `${i + 1} Example Road`, state_of_residence: state, state_of_origin: "Oyo", lga: "", nin: `0000000${n(i + 1, 4)}`,
  employment_date: "2026-01-12", employment_type: "Permanent", status: "Active", client_code: client, site_code: siteCode, grade, shift, deployment_date: client === "HEL" ? "2026-03-02" : "2026-01-12", exit_date: "",
  bank_name: i % 2 ? "GTBank" : "Zenith Bank", account_no: `0100${n(i + 1, 6)}`, account_name: `${NAMES[i][0]} ${NAMES[i][1]}`.toUpperCase(), pfa: "Example Pension Managers", rsa_pin: `PEN0000000${n(i + 1, 5)}`, nhf_no: "", tin: "",
  nok_name: "Next Of Kin Example", nok_relationship: "Spouse", nok_phone: `0805000${n(i + 1, 4)}`, guarantor_name: "", guarantor_phone: "", uniform_size: ["M", "L", "XL", "S"][i % 4],
  gross_override: i === 4 ? 230000 : "", override_reason: i === 4 ? "Agreed at hire, above the structure" : "", override_valid_to: i === 4 ? "2027-12-31" : "", payroll_group: "", payment_batch: "",
}));

const opening: SampleRow[] = [{ staff_no: "EMP-0001", ytd_gross: 900000, ytd_paye: 0, ytd_pension: 72000, loan_balance: 0, advance_balance: 0, last_month: "2026-06" }];
const period: SampleRow[] = [{ staff_no: "EMP-0001", pay_period: "2026-07", days_worked: 26, days_absent: 0, overtime_hours: 4, one_off_earnings: 0, loan_deduction: 0, advance_deduction: 0, fines: 0, arrears: 0, note: "Sample" }];

export const SAMPLE: SampleData = { CLIENTS: clients, SITES_QUOTA: sites, PAY_COMPONENTS: components, SALARY_STRUCTURE: structures, GUARDS: guards, OPENING_BALANCES: opening, PERIOD_INPUTS: period };
