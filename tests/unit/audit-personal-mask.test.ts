import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { maskAuditValues, NOT_RECORDED, PERSONAL_FIELDS } from "@/lib/audit-mask";

/**
 * docs/plans/audit-no-personal-values.md, Part A: whatever is handed to the audit log, fields that are personal by their NAME
 * are masked before the row is written. Pure functions, no database. Every value here is made up.
 */
const masked = (oldValue: unknown, newValue: unknown) => maskAuditValues(oldValue, newValue);
const only = (newValue: unknown) => maskAuditValues(undefined, newValue).newValue;

describe("what is masked", () => {
  it("keeps account and tax numbers as their last four characters", () => {
    expect(only({ accountNumber: "0123456789", debitAccountNumber: "9876543210", taxId: "TIN-00012345", pensionPin: "PEN100000000001" })).toEqual({
      accountNumber: "****6789",
      debitAccountNumber: "****3210",
      taxId: "****2345",
      pensionPin: "****0001",
    });
    expect(only({ accountNumber: 1234567890 })).toEqual({ accountNumber: "****7890" });
  });

  it("keeps the name of a personal field and drops its value", () => {
    const v = {
      email: "zed@sample.test", phone: "08000000001", address: "1 Sample Road", fullName: "Zed Sample", contactPerson: "Yan Sample", accountName: "ZED SAMPLE",
      dpoName: "Xia Sample", dpoEmail: "xia@sample.test", dpoPhone: "08000000002", signatoryName: "Will Sample", guarantor: "Vee Sample", dateOfBirth: "1990-01-01",
    };
    expect(only(v)).toEqual(Object.fromEntries(Object.keys(v).map((k) => [k, NOT_RECORDED])));
  });

  it("says how many addresses a list holds, never which", () => {
    expect(only({ auditAlertEmails: ["a@sample.test", "b@sample.test"], reminderExtraEmails: ["c@sample.test"], extraEmails: [] })).toEqual({
      auditAlertEmails: "2 addresses",
      reminderExtraEmails: "1 address",
      extraEmails: "0 addresses",
    });
  });

  it("reaches nested records and lists, and a whole object held under a personal name", () => {
    expect(only({ previous: { phone: "08000000001" }, people: [{ fullName: "Zed Sample", id: "p1" }], address: { street: "1 Sample Road" } })).toEqual({
      previous: { phone: NOT_RECORDED },
      people: [{ fullName: NOT_RECORDED, id: "p1" }],
      address: NOT_RECORDED,
    });
  });
});

describe("what is left alone", () => {
  it("leaves ids, company and item names, settings, numbers and the lists of field names", () => {
    const v = { id: "c1", name: "Sample Vendor Ltd", bankName: "Sample Bank", status: "ACTIVE", accountNumberLast4: "6789", fields: ["name", "email"], changedFields: ["phone"], reminderEmailsEnabled: true, noEmail: 3 };
    expect(only(v)).toEqual(v);
  });

  it("leaves empty values and yes/no flags, so 'no phone on file' still reads as that", () => {
    const v = { phone: null, email: "", address: "   ", accountNumber: null, contactPerson: false };
    expect(only(v)).toEqual(v);
  });

  it("changes nothing when applied twice", () => {
    const once = only({ accountNumber: "0123456789", phone: "08000000001", extraEmails: ["a@sample.test"] });
    expect(only(once)).toEqual(once);
  });
});

describe("which personal fields changed", () => {
  it("is worked out before masking, so a change is still visible", () => {
    const r = masked({ dpoPhone: "08000000001", dpoName: "Xia Sample", defaultNoticeDays: 30 }, { dpoPhone: "08000000002", dpoName: "Xia Sample", defaultNoticeDays: 60 });
    expect(r.oldValue).toEqual({ dpoPhone: NOT_RECORDED, dpoName: NOT_RECORDED, defaultNoticeDays: 30 });
    expect(r.newValue).toEqual({ dpoPhone: NOT_RECORDED, dpoName: NOT_RECORDED, defaultNoticeDays: 60, personalFieldsChanged: ["dpoPhone"] });
  });

  it("names a nested field by its path, and notices a list that changed", () => {
    const r = masked({ a: { phone: "08000000001" }, extraEmails: ["a@sample.test"] }, { a: { phone: "08000000002" }, extraEmails: ["b@sample.test"] });
    expect((r.newValue as { personalFieldsChanged: string[] }).personalFieldsChanged).toEqual(["a.phone", "extraEmails"]);
  });

  it("is not added when nothing personal changed, or when the entry already lists its changed fields", () => {
    expect(masked({ phone: "08000000001" }, { phone: "08000000001" }).newValue).toEqual({ phone: NOT_RECORDED });
    expect(masked({ extraEmails: ["a@sample.test", "b@sample.test"] }, { extraEmails: ["b@sample.test", "a@sample.test"] }).newValue).toEqual({ extraEmails: "2 addresses" });
    expect(masked({ accountNumber: "0123456789" }, { accountNumber: "0123459999", changedFields: ["accountNumber"] }).newValue).toEqual({ accountNumber: "****9999", changedFields: ["accountNumber"] });
  });
});

describe("it never refuses", () => {
  it("passes back what is not a record, and leaves out what was not given", () => {
    for (const v of [null, "text", 3, true, [], {}]) expect(only(v)).toEqual(v);
    expect(masked(undefined, undefined)).toEqual({ oldValue: undefined, newValue: undefined });
    expect(masked("before", { phone: "08000000001" }).newValue).toEqual({ phone: NOT_RECORDED });
  });
});

/** A column added later must not reach the log just because nobody thought about it. */
describe("every column of the database that looks personal has been decided", () => {
  const LOOKS_PERSONAL = /email|phone|mobile|whatsapp|address|firstname|lastname|middlename|othernames?|surname|fullname|contact|signatory|dpo|guarantor|nextofkin|accountn|^nin|nin$|bvn|birth|gender|idnumber|taxid|pensionpin|name$/i;
  /** Looks personal by its name and is not: ids, companies, institutions, things, and staff users acting in the product (founder, 2026-12-23: keep). */
  const NOT_PERSONAL = new Set([
    "accountNumberLast4", "ninLast4", "name", "normalizedName", "bankName", "categoryName", "clientName", "companyName", "courseName", "criterionName", "departmentName", "fileName", "kpiName",
    "periodName", "siteName", "structureName", "taskName", "sourceName", "prospectName", "headName", "regulatorName", "regulatorContact", "emailDomain", "emailedAt", "reminderEmailsEnabled",
    "siteAddress", "signatoryTitle", "contactRole", "contactId", "primaryContactId", "convertedContactId", "guarantorCategoryIds", "userName", "ownerName", "byName", "reviewerName",
    "verifierName", "supportName",
  ]);

  it("is masked, or is on the list of things that are not personal", () => {
    const schema = readFileSync(join(__dirname, "..", "..", "prisma", "schema.prisma"), "utf8").replace(/\r/g, "");
    const undecided = new Set<string>();
    for (const model of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
      for (const line of model[2].split("\n")) {
        const field = line.match(/^\s{2}(\w+)\s+(String|DateTime|Json)(\[\])?\??/)?.[1];
        if (field && LOOKS_PERSONAL.test(field) && !PERSONAL_FIELDS.has(field) && !NOT_PERSONAL.has(field)) undecided.add(`${model[1]}.${field}`);
      }
    }
    expect([...undecided]).toEqual([]);
  });
});
