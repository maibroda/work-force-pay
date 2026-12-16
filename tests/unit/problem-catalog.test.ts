import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOG, WIRED, catalogEntry, refForCode, withRef } from "@/lib/problem-catalog";
import { classifyMessage } from "@/lib/problem";

/** The hand-written problem catalog (founder's decision 2026-12-15, question 4): 16 entries plus the classifier, tested for known mappings, the unknown-message fallback and safe wording. */
const FOUNDER_LIST = ["PAY-001", "PAY-002", "PAY-003", "PAY-004", "PAY-005", "PAY-006", "PAY-007", "PAY-008", "PAY-009", "INV-001", "INV-002", "INV-003", "INV-004", "CON-001", "PPL-001", "PPL-002"];

describe("the catalog", () => {
  it("is exactly the founder's 16 entries, each with a unique reference and code", () => {
    expect(CATALOG.map((e) => e.ref)).toEqual(FOUNDER_LIST);
    expect(new Set(CATALOG.map((e) => e.problem.code)).size).toBe(16);
  });

  it("gives every entry a title, a cause, a next step and a fix link to a screen that exists", () => {
    for (const e of CATALOG) {
      expect(e.problem.title.trim(), e.ref).not.toBe("");
      expect(e.problem.cause?.trim(), e.ref).toBeTruthy();
      expect(e.problem.nextStep?.trim(), e.ref).toBeTruthy();
      expect(e.problem.fixPath, e.ref).toMatch(/^\//);
      expect(existsSync(path.join(__dirname, "../../src/app/(app)", e.problem.fixPath!, "page.tsx")), `${e.ref} ${e.problem.fixPath}`).toBe(true);
      expect(e.problem.fixLabel?.trim(), e.ref).toBeTruthy();
      expect(e.wiring.trim(), e.ref).not.toBe("");
    }
  });

  it("holds fixed wording only: no placeholder, no name, no amount, no address", () => {
    for (const e of CATALOG) {
      const text = [e.problem.title, e.problem.cause, e.problem.nextStep].join(" ");
      expect(text, e.ref).not.toMatch(/\$\{|\{\{|@|₦|\d{4,}/);
    }
  });

  it("finds an entry by reference and a reference by problem code", () => {
    expect(catalogEntry("PAY-002")?.problem.code).toBe("RULE_MISSING_TAX");
    expect(catalogEntry("NOPE-1")).toBeUndefined();
    expect(refForCode("GL_MAPPING_MISSING")).toBe("INV-004");
    expect(refForCode("RULE_MISSING_PENSION")).toBeUndefined();
    expect(withRef({ code: "RULE_MISSING_PAYROLL", title: "x" }).ref).toBe("PAY-001");
    expect(withRef({ code: "SOMETHING_ELSE", title: "x" }).ref).toBeUndefined();
  });
});

describe("the messages the classifier recognises from the catalog", () => {
  it.each([
    ["Only an approved payroll can be locked.", "PAY-009", "RUN_NOT_APPROVED", "/payroll/runs"],
    ["Invoices can only be generated from a locked payroll.", "INV-001", "INVOICE_PAYROLL_NOT_LOCKED", "/payroll/runs"],
    ["No GL mapping for payroll head BASIC.", "INV-004", "GL_MAPPING_MISSING", "/accounting/mapping"],
  ])("%s", (message, ref, code, fixPath) => {
    expect(classifyMessage(message)).toMatchObject({ ref, code, fixPath });
  });

  it("falls back to no problem for a message it does not know, and for a long self-explaining one", () => {
    expect(classifyMessage("Something entirely unrelated happened.")).toBeNull();
    expect(classifyMessage(`Only an approved payroll can be locked. ${"This payroll names figures and dates. ".repeat(4)}`)).toBeNull();
    expect(classifyMessage("")).toBeNull();
  });

  it("recognises only the entries marked wired, and says why each other entry is not", () => {
    expect(WIRED.map((e) => e.ref)).toEqual(["PAY-001", "PAY-002", "PAY-003", "PAY-009", "INV-001", "INV-004"]);
    for (const e of CATALOG.filter((x) => !WIRED.includes(x))) expect(e.wiring, e.ref).toMatch(/^not wired: \S/);
  });

  it("existing classifier mappings are unchanged", () => {
    expect(classifyMessage("Employee not found.")?.code).toBe("NOT_FOUND");
    expect(classifyMessage("Give a reason.")?.code).toBe("REASON_REQUIRED");
  });
});
