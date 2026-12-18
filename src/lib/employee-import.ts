/**
 * Pure rules for importing employees from a CSV file. No database here.
 *
 * The file is parsed, its columns recognised by name (case and spacing do not matter), and every row checked on its own and against
 * the other rows and the people already on the books. A row with an error is never imported; a warning is something payroll will
 * complain about later (no bank details, no pension PIN) but does not stop the row. Dates are day-first (31/12/1990) or ISO (1990-12-31).
 */
import { normaliseState } from "./nigeria-states";
import { pfaKey } from "./pfas";
import { parseTypedAmount } from "./pay-rate";

export const MAX_IMPORT_ROWS = 1000;

export type ImportKey =
  | "firstName"
  | "middleName"
  | "lastName"
  | "gender"
  | "dateOfBirth"
  | "phone"
  | "email"
  | "address"
  | "stateOfResidence"
  | "nhfContributes"
  | "employmentDate"
  | "category"
  | "department"
  | "bankName"
  | "accountNumber"
  | "accountName"
  | "taxId"
  | "pensionPin"
  | "pfa"
  | "annualRent"
  | "monthlyGross"
  | "salaryStructure"
  | "payEnds";

export const IMPORT_COLUMNS: { key: ImportKey; header: string; required: boolean; aliases: string[]; example: string; help: string }[] = [
  { key: "firstName", header: "First Name", required: true, aliases: ["firstname", "forename", "givenname"], example: "Chinedu", help: "Required" },
  { key: "middleName", header: "Middle Name", required: false, aliases: ["middlename", "othernames"], example: "", help: "" },
  { key: "lastName", header: "Last Name", required: true, aliases: ["lastname", "surname", "familyname"], example: "Okafor", help: "Required" },
  { key: "gender", header: "Gender", required: false, aliases: ["gender", "sex"], example: "Male", help: "Male / Female (or M / F)" },
  { key: "dateOfBirth", header: "Date of Birth", required: false, aliases: ["dateofbirth", "dob", "birthdate"], example: "14/03/1990", help: "DD/MM/YYYY or YYYY-MM-DD" },
  { key: "phone", header: "Phone", required: false, aliases: ["phone", "phonenumber", "mobile", "telephone"], example: "08031234567", help: "" },
  { key: "email", header: "Email", required: false, aliases: ["email", "emailaddress"], example: "", help: "" },
  { key: "stateOfResidence", header: "State of Residence", required: false, aliases: ["stateofresidence", "state", "residencestate", "residentstate"], example: "Lagos", help: "One of the 36 states or FCT. PAYE goes to this state" },
  { key: "nhfContributes", header: "NHF Contribution", required: false, aliases: ["nhfcontribution", "nhf", "nationalhousingfund", "contributestonhf"], example: "No", help: "Yes only if the employee has chosen to contribute 2.5% of basic pay to the National Housing Fund (voluntary)" },
  { key: "address", header: "Address", required: false, aliases: ["address", "homeaddress"], example: "", help: "" },
  { key: "employmentDate", header: "Employment Date", required: true, aliases: ["employmentdate", "datejoined", "startdate", "dateofemployment", "joindate", "datehired", "hiredate", "dateofjoining", "joiningdate"], example: "01/02/2026", help: "Required. DD/MM/YYYY or YYYY-MM-DD" },
  { key: "category", header: "Category", required: true, aliases: ["category", "employeecategory", "grade", "jobcategory"], example: "GUARD", help: "Required. Category code or name, as set up for this client" },
  { key: "department", header: "Department", required: false, aliases: ["department", "dept"], example: "", help: "Department code or name" },
  { key: "bankName", header: "Bank Name", required: false, aliases: ["bankname", "bank"], example: "GTBank", help: "" },
  { key: "accountNumber", header: "Account Number", required: false, aliases: ["accountnumber", "accountno", "acctnumber", "acctno", "nuban"], example: "0123456789", help: "10 digits" },
  { key: "accountName", header: "Account Name", required: false, aliases: ["accountname", "acctname"], example: "CHINEDU OKAFOR", help: "" },
  { key: "taxId", header: "Tax ID", required: false, aliases: ["taxid", "tin", "taxidentificationnumber"], example: "", help: "" },
  { key: "pensionPin", header: "Pension PIN", required: false, aliases: ["pensionpin", "pin", "rsapin"], example: "PEN100200300400", help: "" },
  { key: "pfa", header: "PFA", required: false, aliases: ["pfa", "pensionfundadministrator"], example: "Stanbic IBTC Pension", help: "" },
  { key: "annualRent", header: "Annual Rent", required: false, aliases: ["annualrent", "rent"], example: "", help: "Naira, for rent relief" },
  { key: "monthlyGross", header: "Monthly Gross", required: false, aliases: ["monthlygross", "grosssalary", "monthlygrosssalary", "monthlygrosspay"], example: "", help: "Only for staff paid a personal monthly gross, not from a client contract rate. The MONTHLY amount in naira (not annual). It is a proposal: a payroll manager approves it before it counts" },
  { key: "salaryStructure", header: "Salary Structure", required: false, aliases: ["salarystructure", "structure", "structurecode"], example: "", help: "The salary structure code the gross is split by; leave blank for the company's default. Used only with a Monthly Gross" },
  { key: "payEnds", header: "Pay Ends", required: false, aliases: ["payends", "payenddate", "payrateends", "lastdayofpay"], example: "", help: "Required whenever Monthly Gross is filled: the last day the gross applies (DD/MM/YYYY or YYYY-MM-DD). It does not continue by itself after that day. Without it no pay rate is proposed" },
];

/** The other names a required column goes by, as a person would write them (the stored aliases are normalised: lower case, no spaces), for the message that says what is missing. */
const REQUIRED_ALSO: Partial<Record<ImportKey, string[]>> = {
  firstName: ["First name", "Forename", "Given name"],
  lastName: ["Last name", "Surname", "Family name"],
  employmentDate: ["Date joined", "Start date", "Date of employment", "Join date", "Date hired", "Hire date", "Date of joining", "Joining date"],
  category: ["Employee category", "Grade", "Job category"],
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

// ─────────────────────────────── CSV ───────────────────────────────

/**
 * Turns the bytes of an uploaded file into text, the way Excel may have saved it: UTF-16 (`Unicode Text`, little- or big-endian, with its byte-order mark), UTF-8 with or without
 * a byte-order mark, and otherwise (not valid UTF-8) Windows ANSI, which is what a plain "CSV" is on Windows, so an accented letter survives.
 */
export function decodeCsvBytes(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, "");
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** The separator a file uses: comma, semicolon or tab, from its first lines, ignoring anything inside quotes (Excel uses a semicolon in many regional settings). The usual comma when there is nothing to go on. */
export function detectDelimiter(text: string): string {
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  let lines = 0;
  let sawAny = false;
  for (const c of text.replace(/^﻿/, "")) {
    if (c === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (c === "\n" || c === "\r") {
      if (sawAny && ++lines >= 10) break;
      sawAny = false;
    } else {
      sawAny = true;
      if (c in counts) counts[c]++;
    }
  }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1] || (a[0] === "," ? -1 : 1))[0];
  return best[1] > 0 ? best[0] : ",";
}

/** Parses CSV text: quoted fields, doubled quotes, separators and line breaks inside quotes, a leading byte-order mark, CRLF or LF. The separator is found from the file unless given. */
export function parseCsv(text: string, delimiter: string = detectDelimiter(text)): string[][] {
  const src = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let any = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"') {
      quoted = true;
      any = true;
    } else if (c === delimiter) {
      row.push(field);
      field = "";
      any = true;
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      if (any || field !== "") {
        row.push(field);
        rows.push(row);
      }
      row = [];
      field = "";
      any = false;
    } else {
      field += c;
      any = true;
    }
  }
  if (any || field !== "") {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** One CSV field, quoted when it needs to be. */
export function csvField(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function importTemplateCsv(): string {
  const head = IMPORT_COLUMNS.map((c) => csvField(c.header)).join(",");
  const example = IMPORT_COLUMNS.map((c) => csvField(c.example)).join(",");
  return `${head}\r\n${example}\r\n`;
}

// ─────────────────────────────── Headers ───────────────────────────────

export type HeaderMap = { byIndex: (ImportKey | null)[]; unknown: string[]; missingRequired: string[] };

function headerLookup(): Map<string, ImportKey> {
  const lookup = new Map<string, ImportKey>();
  for (const c of IMPORT_COLUMNS) {
    lookup.set(norm(c.header), c.key);
    for (const a of c.aliases) lookup.set(a, c.key);
  }
  return lookup;
}

/** Which of the first rows is the header: the one with the most recognised column names (a title or a note may come first). The first row when none stands out. */
export function findHeaderRow(table: string[][]): number {
  const lookup = headerLookup();
  let best = 0;
  let bestCount = 0;
  table.slice(0, 10).forEach((row, i) => {
    const n = new Set(row.map((h) => lookup.get(norm(h))).filter(Boolean)).size;
    if (n > bestCount) {
      best = i;
      bestCount = n;
    }
  });
  return bestCount >= 2 ? best : 0;
}

export function mapHeaders(header: string[]): HeaderMap {
  const lookup = headerLookup();
  const seen = new Set<ImportKey>();
  const unknown: string[] = [];
  const byIndex = header.map((h) => {
    const key = lookup.get(norm(h)) ?? null;
    if (!key) {
      if (h.trim()) unknown.push(h.trim());
      return null;
    }
    if (seen.has(key)) {
      unknown.push(`${h.trim()} (repeated)`);
      return null;
    }
    seen.add(key);
    return key;
  });
  const missingRequired = IMPORT_COLUMNS.filter((c) => c.required && !seen.has(c.key)).map((c) => c.header);
  return { byIndex, unknown, missingRequired };
}

// ─────────────────────────────── Values ───────────────────────────────

/** A real calendar date from DD/MM/YYYY, D-M-YYYY or YYYY-MM-DD, as YYYY-MM-DD; null if it is not one. */
export function parseDate(s: string): string | null {
  const t = s.trim();
  let y: number, m: number, d: number;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (match) [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else if ((match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t))) [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Digits only, with +234 / 234 turned into a leading 0, so the same number written two ways compares equal. */
export function normalizePhone(s: string): string {
  const digits = s.replace(/\D/g, "");
  return digits.startsWith("234") && digits.length === 13 ? `0${digits.slice(3)}` : digits;
}

const nameKey = (a: string, b: string) => (a + b).toLowerCase().replace(/[^a-z]/g, "");

export type ExistingPerson = {
  employeeNumber: string;
  firstName: string;
  lastName: string;
  accountNumber: string | null;
  taxId: string | null;
  pensionPin: string | null;
  phone: string | null;
  dateOfBirth: string | null;
};

export type Lookup = { id: string; code: string | null; name: string };

export type ImportRowResult = {
  /** Line in the file (the header is line 1). */
  line: number;
  raw: Record<string, string>;
  errors: string[];
  warnings: string[];
  /** Ready for the employee service when there are no errors. */
  employee?: {
    firstName: string;
    middleName?: string;
    lastName: string;
    gender?: "MALE" | "FEMALE";
    dateOfBirth?: string;
    phone?: string;
    email?: string;
    address?: string;
    stateOfResidence?: string;
    nhfContributes?: boolean;
    employmentDate: string;
    categoryId: string;
    departmentId?: string;
    bankName?: string;
    accountNumber?: string;
    accountName?: string;
    taxId?: string;
    pensionPin?: string;
    pfa?: string;
    annualRent?: number;
    monthlyGross?: string;
    salaryStructure?: string;
    /** The last day the personal gross applies (YYYY-MM-DD); present only together with monthlyGross. */
    payEnds?: string;
  };
};

function find(list: Lookup[], v: string): Lookup | undefined {
  const k = norm(v);
  return list.find((l) => (l.code && norm(l.code) === k) || norm(l.name) === k);
}

export type ImportCheck = {
  fatal: string | null;
  headers: HeaderMap | null;
  rows: ImportRowResult[];
  summary: { total: number; ok: number; warnings: number; errors: number };
};

/** Checks a whole file. `today` is YYYY-MM-DD. */
export function checkImport(
  csv: string,
  ref: { categories: Lookup[]; departments: Lookup[]; existing: ExistingPerson[]; today: string; /** Whether a bank name can be turned into a bank code for the payment file. */ knownBank?: (name: string) => boolean; /** The company's list of pension fund administrators. Empty or left out: any PFA typed is kept. */ pfas?: { name: string; active: boolean }[]; /** The codes of the company's active salary structures, to check a Salary Structure column against. Left out: not checked. */ structureCodes?: string[] },
): ImportCheck {
  const empty = (fatal: string): ImportCheck => ({ fatal, headers: null, rows: [], summary: { total: 0, ok: 0, warnings: 0, errors: 0 } });
  const table = parseCsv(csv);
  if (table.length < 2) return empty("The file has no rows. It needs a header row and at least one employee.");
  const headerRow = findHeaderRow(table);
  const headers = mapHeaders(table[headerRow]);
  if (headers.missingRequired.length) {
    const found = table[headerRow].map((h) => h.trim()).filter(Boolean).map((h) => `"${h}"`).join(", ") || "(nothing)";
    const also = IMPORT_COLUMNS.filter((c) => headers.missingRequired.includes(c.header)).map((c) => `${c.header} (also accepted: ${(REQUIRED_ALSO[c.key] ?? []).join(", ")})`).join("; ");
    return { ...empty(`The file is missing required column(s): ${headers.missingRequired.join(", ")}. I found: ${found}. Rename the columns to match (case and spacing do not matter): ${also}.`), headers };
  }
  const body = table.slice(headerRow + 1).filter((r) => r.some((c) => c.trim() !== ""));
  if (body.length > MAX_IMPORT_ROWS) return { ...empty(`The file has ${body.length} rows; the limit is ${MAX_IMPORT_ROWS} per import. Split it.`), headers };

  // keys already taken, by people on the books (active staff only matter for payroll, but a leaver's number can't be reused either)
  const takenAccount = new Map<string, string>();
  const takenTax = new Map<string, string>();
  const takenPin = new Map<string, string>();
  const takenPhone = new Map<string, string>();
  const takenName = new Map<string, string>();
  for (const p of ref.existing) {
    if (p.accountNumber) takenAccount.set(p.accountNumber, p.employeeNumber);
    if (p.taxId) takenTax.set(p.taxId.toLowerCase(), p.employeeNumber);
    if (p.pensionPin) takenPin.set(p.pensionPin.toLowerCase(), p.employeeNumber);
    if (p.phone) takenPhone.set(normalizePhone(p.phone), p.employeeNumber);
    if (p.dateOfBirth) takenName.set(`${nameKey(p.firstName, p.lastName)}|${p.dateOfBirth}`, p.employeeNumber);
  }
  const inFile = { account: new Map<string, number>(), tax: new Map<string, number>(), pin: new Map<string, number>(), phone: new Map<string, number>(), name: new Map<string, number>() };

  const rows: ImportRowResult[] = body.map((cells, i) => {
    const raw: Record<string, string> = {};
    headers.byIndex.forEach((k, idx) => {
      if (k) raw[k] = (cells[idx] ?? "").trim();
    });
    const get = (k: ImportKey) => raw[k] ?? "";
    const line = headerRow + i + 2;
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!get("firstName")) errors.push("First name is missing.");
    if (!get("lastName")) errors.push("Last name is missing.");

    let gender: "MALE" | "FEMALE" | undefined;
    if (get("gender")) {
      const g = get("gender").toLowerCase();
      if (g === "m" || g === "male") gender = "MALE";
      else if (g === "f" || g === "female") gender = "FEMALE";
      else errors.push(`Gender "${get("gender")}" is not Male or Female.`);
    }

    let dateOfBirth: string | undefined;
    if (get("dateOfBirth")) {
      const dob = parseDate(get("dateOfBirth"));
      if (!dob) errors.push(`Date of birth "${get("dateOfBirth")}" is not a date (use DD/MM/YYYY).`);
      else {
        dateOfBirth = dob;
        const age = (Date.parse(ref.today) - Date.parse(dob)) / (365.25 * 86400000);
        if (age < 0) errors.push("Date of birth is in the future.");
        else if (age < 16 || age > 75) warnings.push(`Date of birth makes this person ${Math.floor(age)} years old. Check it.`);
      }
    }

    let employmentDate = "";
    if (!get("employmentDate")) errors.push("Employment date is missing.");
    else {
      const ed = parseDate(get("employmentDate"));
      if (!ed) errors.push(`Employment date "${get("employmentDate")}" is not a date (use DD/MM/YYYY).`);
      else {
        employmentDate = ed;
        if (ed > ref.today) warnings.push("Employment date is in the future.");
        if (dateOfBirth && ed < dateOfBirth) errors.push("Employment date is before the date of birth.");
      }
    }

    const cat = get("category") ? find(ref.categories, get("category")) : undefined;
    if (!get("category")) errors.push("Category is missing.");
    else if (!cat) errors.push(`Category "${get("category")}" is not one of: ${ref.categories.map((c) => c.code ?? c.name).join(", ") || "(none set up)"}.`);

    let dep: Lookup | undefined;
    if (get("department")) {
      dep = find(ref.departments, get("department"));
      if (!dep) errors.push(`Department "${get("department")}" is not one of: ${ref.departments.map((c) => c.code ?? c.name).join(", ") || "(none set up)"}.`);
    }

    const nhfText = get("nhfContributes").trim().toLowerCase();
    const nhfChoice = !["yes", "y", "true", "1"].includes(nhfText) ? (nhfText && !["no", "n", "false", "0"].includes(nhfText) ? undefined : false) : true;
    if (nhfText && nhfChoice === undefined) warnings.push(`NHF contribution "${get("nhfContributes")}" is not Yes or No, so it was left as No (NHF is voluntary: only Yes starts it).`);
    const state = get("stateOfResidence") ? normaliseState(get("stateOfResidence")) : null;
    if (get("stateOfResidence") && !state)
      warnings.push(`State "${get("stateOfResidence")}" is not one of the 36 states or FCT, so it was left blank: this person's PAYE will go on the "State not recorded" line until it is set.`);

    if (get("email") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(get("email"))) errors.push(`Email "${get("email")}" is not valid.`);

    let annualRent: number | undefined;
    if (get("annualRent")) {
      const n = Number(get("annualRent").replace(/,/g, ""));
      if (!Number.isFinite(n) || n < 0) errors.push(`Annual rent "${get("annualRent")}" is not an amount.`);
      else annualRent = n;
    }

    const account = get("accountNumber").replace(/\s/g, "");
    if (account && !/^\d{10}$/.test(account)) errors.push(`Account number "${get("accountNumber")}" must be 10 digits.`);
    if (!account && !get("bankName")) warnings.push("No bank details: this person can't be paid until they are added.");
    else {
      if (account && !get("bankName")) warnings.push("Account number without a bank name.");
      if (!account && get("bankName")) warnings.push("Bank name without an account number.");
      if (account && !get("accountName")) warnings.push("Account number without an account name.");
    }
    if (get("bankName") && ref.knownBank && !ref.knownBank(get("bankName"))) warnings.push(`Bank "${get("bankName")}" is not in the bank list, so this person can't go in the bank payment file until the list or the name is put right.`);
    // the PFA is held to the company's list once it has one; a name that does not match does not stop the row: the person is saved without a PFA, to be completed later
    let pfa = get("pfa");
    if (pfa && ref.pfas && ref.pfas.length) {
      const hit = ref.pfas.find((p) => pfaKey(p.name) === pfaKey(pfa));
      if (!hit) {
        warnings.push(`PFA "${pfa}" is not on your list of pension fund administrators, so it was left blank. Add it under Employees → Pension fund administrators, then set it on this person's record.`);
        pfa = "";
      } else if (!hit.active) {
        warnings.push(`PFA "${hit.name}" is switched off on your list of pension fund administrators, so it was left blank. Switch it on under Employees → Pension fund administrators, or choose another, then set it on this person's record.`);
        pfa = "";
      } else pfa = hit.name;
    }
    if (!get("pensionPin") || !pfa) warnings.push("Pension PIN or PFA is missing.");
    if (!get("taxId")) warnings.push("Tax ID is missing.");

    // a personal monthly gross becomes a PROPOSAL (a payroll manager approves it). One that cannot be used does not stop the person being captured: they are saved without a pay rate.
    // CHANGED 2026-12-18 (the founder's answers, docs/plans/csv-import-pay-rate-expiry.md): a personal gross from the import must end on a date. With no usable Pay Ends date the gross is treated like any other
    // gross that cannot be used: a warning, the person is still saved, and NO pay rate is proposed (so nothing open-ended is ever created from a file).
    let payRate: { gross: string; structure?: string; ends?: string } | null = null;
    if (get("monthlyGross")) {
      const gross = parseTypedAmount(get("monthlyGross"));
      if (gross === null) warnings.push(`Monthly gross "${get("monthlyGross")}" is not a monthly amount in naira (at most two decimals; an annual figure is not accepted), so it was left blank and no pay rate was proposed. Set it on the employee's record.`);
      else if (get("salaryStructure")) {
        const code = ref.structureCodes ? ref.structureCodes.find((c) => norm(c) === norm(get("salaryStructure"))) : get("salaryStructure");
        if (!code) warnings.push(`Salary structure "${get("salaryStructure")}" is not one of this company's active salary structures, so no pay rate was proposed. Fix the code in the file, or set the pay rate on the employee's record.`);
        else payRate = { gross, structure: code };
      } else payRate = { gross };
      if (payRate) {
        const endsRaw = get("payEnds");
        const ends = endsRaw ? parseDate(endsRaw) : null;
        if (!endsRaw) {
          warnings.push("Pay Ends is missing: a personal gross needs the last day it applies, so no pay rate was proposed. Add the date in the file, or set the pay rate on the employee's record.");
          payRate = null;
        } else if (!ends) {
          warnings.push(`Pay Ends "${endsRaw}" is not a date (use DD/MM/YYYY), so no pay rate was proposed. Fix the date in the file, or set the pay rate on the employee's record.`);
          payRate = null;
        } else if (employmentDate && ends <= employmentDate) {
          warnings.push(`Pay Ends ${ends} is not after the day the pay starts (${employmentDate}), so no pay rate was proposed. Fix the date in the file, or set the pay rate on the employee's record.`);
          payRate = null;
        } else payRate.ends = ends;
      }
    } else if (get("payEnds")) warnings.push(`Pay Ends "${get("payEnds")}" was ignored: there is no Monthly Gross on this row.`);

    const phone = get("phone") ? normalizePhone(get("phone")) : "";
    if (get("phone") && !/^0\d{10}$/.test(phone)) warnings.push(`Phone "${get("phone")}" is not an 11-digit Nigerian number.`);

    // duplicates against the books, then against earlier rows of this file
    const dup = (label: string, existing: string | undefined, fileLine: number | undefined, severe: boolean) => {
      const msg = existing ? `${label} is already held by ${existing}.` : fileLine ? `${label} also appears on line ${fileLine}.` : null;
      if (msg) (severe ? errors : warnings).push(msg);
    };
    if (account) {
      dup("Account number", takenAccount.get(account), inFile.account.get(account), true);
      if (!inFile.account.has(account)) inFile.account.set(account, line);
    }
    if (get("taxId")) {
      const k = get("taxId").toLowerCase();
      dup("Tax ID", takenTax.get(k), inFile.tax.get(k), true);
      if (!inFile.tax.has(k)) inFile.tax.set(k, line);
    }
    if (get("pensionPin")) {
      const k = get("pensionPin").toLowerCase();
      dup("Pension PIN", takenPin.get(k), inFile.pin.get(k), true);
      if (!inFile.pin.has(k)) inFile.pin.set(k, line);
    }
    if (phone) {
      dup("Phone number", takenPhone.get(phone), inFile.phone.get(phone), false);
      if (!inFile.phone.has(phone)) inFile.phone.set(phone, line);
    }
    if (get("firstName") && get("lastName") && dateOfBirth) {
      const k = `${nameKey(get("firstName"), get("lastName"))}|${dateOfBirth}`;
      dup("Someone with this name and date of birth", takenName.get(k), inFile.name.get(k), true);
      if (!inFile.name.has(k)) inFile.name.set(k, line);
    }

    const result: ImportRowResult = { line, raw, errors, warnings };
    if (!errors.length && cat) {
      result.employee = {
        firstName: get("firstName"),
        ...(get("middleName") ? { middleName: get("middleName") } : {}),
        lastName: get("lastName"),
        ...(gender ? { gender } : {}),
        ...(dateOfBirth ? { dateOfBirth } : {}),
        ...(get("phone") ? { phone: get("phone") } : {}),
        ...(get("email") ? { email: get("email") } : {}),
        ...(get("address") ? { address: get("address") } : {}),
        ...(state ? { stateOfResidence: state } : {}),
        ...(nhfChoice === true ? { nhfContributes: true } : {}),
        employmentDate,
        categoryId: cat.id,
        ...(dep ? { departmentId: dep.id } : {}),
        ...(get("bankName") ? { bankName: get("bankName") } : {}),
        ...(account ? { accountNumber: account } : {}),
        ...(get("accountName") ? { accountName: get("accountName") } : {}),
        ...(get("taxId") ? { taxId: get("taxId") } : {}),
        ...(get("pensionPin") ? { pensionPin: get("pensionPin") } : {}),
        ...(pfa ? { pfa } : {}),
        ...(annualRent !== undefined ? { annualRent } : {}),
        ...(payRate ? { monthlyGross: payRate.gross, ...(payRate.structure ? { salaryStructure: payRate.structure } : {}), ...(payRate.ends ? { payEnds: payRate.ends } : {}) } : {}),
      };
    }
    return result;
  });

  return {
    fatal: null,
    headers,
    rows,
    summary: {
      total: rows.length,
      errors: rows.filter((r) => r.errors.length).length,
      warnings: rows.filter((r) => !r.errors.length && r.warnings.length).length,
      ok: rows.filter((r) => !r.errors.length && !r.warnings.length).length,
    },
  };
}
