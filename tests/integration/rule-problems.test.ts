import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { db } from "@/lib/db";
import { d } from "@/lib/dates";
import type { BusinessError } from "@/server/services/_base";
import { employerCostRuleFor, payrollRuleFor, pensionRuleFor, taxRuleFor } from "@/server/services/statutory";
import { assertPayrollSetupReady } from "@/server/services/payroll-setup";
import { isolatedOrg } from "../helpers";

/**
 * STRUCTURED ERRORS: the errors that need a screen to fix them carry the link to it. The wording of each message is unchanged (other tests match it); what is new is the problem. Invented data only.
 */
const caught = async (f: () => Promise<unknown>) => {
  try {
    await f();
  } catch (e) {
    return e as BusinessError;
  }
  throw new Error("expected a refusal");
};
const pageExists = (path: string) => existsSync(join(process.cwd(), "src/app/(app)", path.split("?")[0], "page.tsx"));

describe("a missing rule says which screen adds it", () => {
  it.each([
    ["PAYE", (o: string) => taxRuleFor(db, o, d("2087-07-31")), /No active PAYE tax rule/, "RULE_MISSING_TAX", "/settings/statutory"],
    ["pension", (o: string) => pensionRuleFor(db, o, d("2087-07-31")), /No pension rule/, "RULE_MISSING_PENSION", "/settings/statutory"],
    ["payroll rule", (o: string) => payrollRuleFor(db, o, d("2087-07-31")), /No payroll rule/, "RULE_MISSING_PAYROLL", "/settings/payroll-rules"],
    ["employer cost", (o: string) => employerCostRuleFor(db, o, d("2087-07-31")), /No employer cost rule/, "RULE_MISSING_EMPLOYER_COST", "/settings/employer-costs"],
  ])("%s", async (_n, call, msg, code, path) => {
    const t = await isolatedOrg();
    const e = await caught(() => call(t.org.id));
    expect(e.message).toMatch(msg);
    expect(e.problem).toMatchObject({ code, fixPath: path });
    expect(e.problem?.fixLabel).toBeTruthy();
    expect(e.problem?.cause).toMatch(/payroll date|period/i);
    expect(pageExists(e.problem!.fixPath!)).toBe(true);
  });
});

describe("a payroll that cannot start says where to begin", () => {
  it("links to the first rule book that is not in place, and keeps the full message", async () => {
    const t = await isolatedOrg();
    const e = await caught(() => assertPayrollSetupReady(db, t.org.id, d("2087-07-31"), "July 2087"));
    expect(e.message).toMatch(/Payroll for July 2087 cannot start: 4 of the 4 rule books/);
    expect(e.problem).toMatchObject({ code: "PAYROLL_SETUP_INCOMPLETE" });
    expect(e.problem?.fixPath).toBeTruthy();
    expect(pageExists(e.problem!.fixPath!)).toBe(true);
    expect(e.problem?.fixLabel).toMatch(/PAYE|Pension|Payroll|Employer/i);
  });
});

describe("the catalog reference on a missing-rule error (founder's catalog, PAY-001 to PAY-003)", () => {
  it.each([
    ["payroll rule", (o: string) => payrollRuleFor(db, o, d("2087-07-31")), "PAY-001"],
    ["PAYE", (o: string) => taxRuleFor(db, o, d("2087-07-31")), "PAY-002"],
    ["employer cost", (o: string) => employerCostRuleFor(db, o, d("2087-07-31")), "PAY-003"],
    ["pension (not in the catalog)", (o: string) => pensionRuleFor(db, o, d("2087-07-31")), undefined],
  ])("%s", async (_n, call, ref) => {
    const t = await isolatedOrg();
    const e = await caught(() => call(t.org.id));
    expect(e.problem?.ref).toBe(ref);
  });
});
