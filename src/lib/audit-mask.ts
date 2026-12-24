/**
 * What the audit log may say about an employee's master data.
 *
 * Chosen by the founder on 2026-11-19: bank, tax and pension NUMBERS go in as their last four characters; the employee's own details (name, date of birth, phone, email, address, account name,
 * declared rent, gender) go in as the NAME of the changed field only, never the value. A bank change keeps the old and new last four, so the fraud trail still works. The employee record itself holds
 * every value, and erasure clears it there; the audit log is append-only and cannot be reached on erasure, so it must never hold the values (CLAUDE.md rule 5: masked in logs).
 *
 * A field this file does not list is treated as PERSONAL, so a column added to the employee later can never leak into the log by default. Pure functions, no database.
 */

/** Held as the last four characters only. */
export const NUMBER_FIELDS = ["accountNumber", "taxId", "pensionPin"] as const;

/** Safe to show as they are: ids, dates, statuses, flags, and the names of institutions (a bank, a pension administrator), none of which identifies the person on its own. */
export const PLAIN_FIELDS = [
  "employeeNumber",
  "status",
  "payingBankId",
  "nhfContributes",
  "nhfOptedInOn",
  "stateOfResidence",
  "employmentDate",
  "exitDate",
  "anonymizedAt",
  "categoryId",
  "departmentId",
  "bankName",
  "pfa",
  "currentClientId",
  "currentBeatId",
  "reportingManagerId",
  "importBatchId",
] as const;

/** Row bookkeeping that says nothing about the person and changes on every save: left out altogether. */
const BOOKKEEPING = new Set(["id", "organizationId", "createdAt", "updatedAt"]);

/** The last four characters of a number, the rest hidden; four or fewer are hidden entirely. Empty says nothing. */
export function lastFour(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  if (!s) return null;
  return s.length <= 4 ? "****" : `****${s.slice(-4)}`;
}

/** A value reduced to something comparable: dates by their day, decimals by their number, empty as nothing. */
function normal(v: unknown): string | boolean | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "boolean") return v;
  const s = typeof v === "string" ? v.trim() : String(v);
  if (!s) return null;
  return /^-?\d+\.\d+$/.test(s) ? String(Number(s)) : s;
}

const isNumberField = (k: string) => (NUMBER_FIELDS as readonly string[]).includes(k);
const isPlainField = (k: string) => (PLAIN_FIELDS as readonly string[]).includes(k);

/**
 * The audit entry for a change to employee master data: the old and new values of the fields that changed, shown only where they are safe (plain fields as they are, numbers as their last four),
 * and the names of every field that changed (including the personal ones, whose values are never shown). A new record is a change from nothing. Pass `keys` to look at some fields only.
 */
export function maskedChange(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  keys?: readonly string[],
): { oldValue: Record<string, unknown>; newValue: Record<string, unknown> & { changedFields: string[] } } {
  const all = keys ?? [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const changedFields: string[] = [];
  const oldValue: Record<string, unknown> = {};
  const newValue: Record<string, unknown> = {};
  for (const k of all) {
    if (BOOKKEEPING.has(k)) continue;
    const o = normal(before[k]);
    const n = normal(after[k]);
    if (o === n) continue;
    changedFields.push(k);
    if (isNumberField(k)) {
      const ol = lastFour(before[k]);
      const nl = lastFour(after[k]);
      if (ol !== null) oldValue[k] = ol;
      if (nl !== null) newValue[k] = nl;
    } else if (isPlainField(k)) {
      if (o !== null) oldValue[k] = o;
      if (n !== null) newValue[k] = n;
    }
  }
  return { oldValue, newValue: { ...newValue, changedFields: changedFields.sort() } };
}

/*
 * THE MASK INSIDE THE AUDIT WRITE (docs/plans/audit-no-personal-values.md, founder's go 2026-12-23).
 *
 * Every entry goes through this just before it is stored, so a whole record handed to the log (`newValue: vendor`) cannot carry a person's details into it. It works by the NAME of the field, at
 * any depth: account and tax numbers keep their last four characters, personal details keep only the field name, and a list of addresses becomes how many there were. A plain `name` is left: it is
 * usually a company or a thing. It never refuses and never throws, so it cannot stop a payroll step.
 */

export const NOT_RECORDED = "(not recorded)";

/** Kept as the last four characters. */
const MASKED_NUMBERS = new Set<string>([...NUMBER_FIELDS, "debitAccountNumber"]);
/** Lists of addresses: only how many. */
const MASKED_LISTS = new Set(["auditAlertEmails", "reminderExtraEmails", "extraEmails"]);
/** The field name is kept, the value is not. */
const MASKED_DETAILS = new Set([
  "email", "emails", "emailAddress", "contactEmail", "dpoEmail", "toEmail",
  "phone", "altPhone", "phoneE164", "whatsappE164", "contactPhone", "contactPhoneE164", "dpoPhone",
  "address", "employerAddress",
  "fullName", "firstName", "middleName", "lastName", "contactName", "contactPerson", "siteContact", "accountName", "employeeName", "recipientName", "requesterName", "authorName", "dpoName",
  "signatoryName", "guarantor",
  "dateOfBirth", "gender", "idNumber", "ninEnc", "ninHash", "accountNumberHash", "taxIdHash", "pensionPinHash",
]);

/** Every field name the mask acts on. A test holds the database's columns against it. */
export const PERSONAL_FIELDS: ReadonlySet<string> = new Set([...MASKED_NUMBERS, ...MASKED_LISTS, ...MASKED_DETAILS]);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Nothing there to hide: no value, or a yes/no. "No phone on file" still reads as that. */
const saysNothing = (v: unknown) => v === null || v === undefined || typeof v === "boolean" || (typeof v === "string" && !v.trim());
const ALREADY_COUNTED = /^\d+ address(es)?$/;

function hidden(key: string, v: unknown): unknown {
  if (saysNothing(v) || v === NOT_RECORDED) return v;
  if (MASKED_LISTS.has(key)) {
    if (Array.isArray(v)) return `${v.length} ${v.length === 1 ? "address" : "addresses"}`;
    return typeof v === "string" && ALREADY_COUNTED.test(v) ? v : NOT_RECORDED;
  }
  if (typeof v === "number") return MASKED_NUMBERS.has(key) ? lastFour(v) : v;
  if (MASKED_NUMBERS.has(key) && typeof v === "string") return lastFour(v);
  return NOT_RECORDED;
}

function mask(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(mask);
  if (!isRecord(v)) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, PERSONAL_FIELDS.has(k) ? hidden(k, x) : mask(x)]));
}

/** For comparing before and after: the order of a list of addresses is not a change, and an empty value is no value. */
const comparable = (v: unknown) => (saysNothing(v) && typeof v !== "boolean" ? "" : JSON.stringify(Array.isArray(v) ? [...v].map((x) => JSON.stringify(x)).sort() : v));

/** The paths of the personal fields that differ. Worked out BEFORE masking, so that a change stays visible once the values are gone. */
function changedPersonal(before: unknown, after: unknown, path = ""): string[] {
  if (!isRecord(before) || !isRecord(after)) return [];
  return Object.keys(after)
    .filter((k) => Object.prototype.hasOwnProperty.call(before, k))
    .flatMap((k) => {
      if (PERSONAL_FIELDS.has(k)) return comparable(before[k]) === comparable(after[k]) ? [] : [path + k];
      return changedPersonal(before[k], after[k], `${path}${k}.`);
    });
}

/**
 * The before and after of an audit entry, safe to store. Give it plain JSON (dates and decimals already turned into text).
 * An entry that already lists its `changedFields` (employee master data) is not given a second list.
 */
export function maskAuditValues(oldValue: unknown, newValue: unknown): { oldValue: unknown; newValue: unknown } {
  const changed = changedPersonal(oldValue, newValue).sort();
  const after = mask(newValue);
  return {
    oldValue: mask(oldValue),
    newValue: changed.length && isRecord(after) && !("changedFields" in after) ? { ...after, personalFieldsChanged: changed } : after,
  };
}

/** A payroll finding as the audit log refers to it: which finding it was, never its message, which usually names the employee and can carry pay figures. */
export const findingRef = (i: { code: string; category: string; severity: string; runId: string; employeeId: string | null }) =>
  ({ code: i.code, category: i.category, severity: i.severity, runId: i.runId, employeeId: i.employeeId });
