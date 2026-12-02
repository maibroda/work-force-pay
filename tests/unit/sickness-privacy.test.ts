import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ACCESS_KINDS, ACCESS_KIND_LABELS, RECORD_KINDS, SENSITIVE_COLUMN_KEYS, isRecordKind, isSensitiveReport } from "@/lib/sensitive-access";

/**
 * Legal governance, PIECE G5 (docs/plans/legal-governance-g5-explain-back.md; the founder's choices of 2026-12-03): privacy hardening for P7, sickness data. Pure rules and a guard over the source: who may read a sickness spell, and what the record of access says.
 * The founder's rule of governance step 2a stands: a read of a sensitive record is logged BY THE RECORD, never by the person, so the log cannot reveal that a named person has a sickness spell.
 */
describe("a sickness record is logged by the record, never by the person", () => {
  it("is a record kind, so it is shown by a reference or a count and never by an employee", () => {
    expect(RECORD_KINDS).toContain("SICKNESS");
    expect(ACCESS_KINDS).toContain("SICKNESS");
    expect(isRecordKind("SICKNESS")).toBe(true);
  });

  it("has a label that names no person and no illness", () => {
    const label = ACCESS_KIND_LABELS.SICKNESS;
    expect(label.length).toBeGreaterThan(5);
    expect(label).not.toMatch(/employee'?s? (name|details)/i);
    expect(label).not.toMatch(/diagnos|illness|condition|disease/i);
  });
});

describe("a report with a sick pay column is a sensitive report", () => {
  it("counts the sick pay column of the hourly pay reports, as it counts bank, tax and pension columns", () => {
    expect(SENSITIVE_COLUMN_KEYS).toContain("sickPay");
    expect(isSensitiveReport([{ key: "employee" }, { key: "sickPay" }])).toBe(true);
    expect(isSensitiveReport([{ key: "accountNumber" }])).toBe(true);
  });

  it("leaves reports with no sensitive column alone, so opening them is not logged", () => {
    expect(isSensitiveReport([{ key: "employee" }, { key: "leavePay" }, { key: "holidayPay" }])).toBe(false);
  });
});

// A guard over the source, in the style of the demo-flag guard: the files that read or write a sickness spell are listed here on purpose. A new file that starts to touch the sickness table has to be added by a person who has looked at it,
// and the access it gives has to be logged (src/server/services/sick-leave.ts) or be pay (the payroll files).
const ROOT = path.resolve(__dirname, "../..");
function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}
const files = walk(path.join(ROOT, "src")).map((f) => ({ rel: path.relative(ROOT, f).split(path.sep).join("/"), text: fs.readFileSync(f, "utf8") }));

describe("who may touch the sickness table", () => {
  it("only the sickness service, the sick and holiday pay that reads the approved days, the payroll that reports a cancelled spell, the person's own data export, and the access log that checks a spell id is real before it logs it touch it", () => {
    const touching = files.filter((f) => /\.sickSpell\./.test(f.text)).map((f) => f.rel).sort();
    expect(touching).toEqual(["src/server/services/data-requests.ts", "src/server/services/holiday-pay.ts", "src/server/services/payroll.ts", "src/server/services/sensitive-access.ts", "src/server/services/sick-leave.ts", "src/server/services/sick-pay.ts"]);
  });

  it("only the sickness service and the two screens that show it call the functions that read a person's sickness", () => {
    const calling = files.filter((f) => /\b(listSickSpells|listMedicalCertificates|sickLeaveBalance|mySickLeave)\b/.test(f.text)).map((f) => f.rel).sort();
    expect(calling).toEqual(["src/app/(app)/leave/page.tsx", "src/app/(app)/me/leave/page.tsx", "src/server/services/sick-leave.ts"]);
  });

  it("no screen reads the sickness table directly: a screen goes through the service, which logs the read", () => {
    const screens = files.filter((f) => f.rel.startsWith("src/app/") && /\bsickSpell\b/.test(f.text)).map((f) => f.rel);
    expect(screens).toEqual([]);
  });
});
