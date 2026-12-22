import { describe, expect, it } from "vitest";
import { checkChapterText } from "@/lib/help/content-rules";

/**
 * The manual's content rules (plan docs/plans/user-manual.md, section 6): synthetic data only, no statutory rate or threshold typed into the text (CLAUDE.md rule 3),
 * no raw HTML. These tests show the rules catch what they should, so a chapter that breaks one fails the build.
 */
const flags = (s: string) => checkChapterText(s).map((m) => m.rule);

describe("synthetic data only", () => {
  it("flags an email that does not end in .test", () => {
    expect(flags("Write to someone@gmail.com.")).toContain("email");
    expect(flags("Write to a@company.ng")).toContain("email");
  });
  it("accepts the invented .test addresses of the demo company", () => {
    expect(flags("Sign in as payroll@demosecurity.test with the demo password.")).not.toContain("email");
  });
  it("flags a run of 10 or 11 digits that could be an account number, NIN or BVN", () => {
    expect(flags("Account 0123456789 at the bank.")).toContain("long-number");
    expect(flags("NIN 12345678901 on file.")).toContain("long-number");
    expect(flags("Account 0123 4567 89")).toContain("long-number");
    expect(flags("Account 0123-4567-89")).toContain("long-number");
  });
  it("accepts ordinary numbers: money with commas, years, short ids", () => {
    expect(flags("A gross of 150,000.00 for 2027, run 12, EMP-000025.")).toEqual([]);
  });
});

describe("no statutory rate or threshold in the text", () => {
  it("flags a percentage in a sentence about PAYE, pension, NHF, NSITF, ITF or tax", () => {
    for (const s of ["Pension is 8% of basic.", "PAYE starts at 15 %.", "The NHF rate is 2.5% of basic.", "NSITF is 1 percent.", "ITF takes 1%.", "Tax is charged at 21%."]) expect(flags(s), s).toContain("statutory-figure");
  });
  it("flags a naira amount in a sentence about tax or pension", () => {
    expect(flags("Tax is zero up to ₦800,000 a year.")).toContain("statutory-figure");
    expect(flags("Pension relief up to NGN 500,000.")).toContain("statutory-figure");
  });
  it("accepts the same words without a figure, and a figure in a sentence that is not about a statutory item", () => {
    expect(flags("The pension rate comes from the Statutory Rule Library and must be verified.")).toEqual([]);
    expect(flags("A guard works 8 hours on a weekday and is paid 1,000.00 an hour in the demo company.")).toEqual([]);
    expect(flags("Leave pay is 2.5% of the Basic part in the demo company.")).toEqual([]);
  });
  it("judges each sentence on its own", () => {
    expect(flags("The pension rate is set in the library. The demo guard earns 12% more at night.")).toEqual([]);
    expect(flags("Overtime is 150%. The pension rate is 8%.")).toContain("statutory-figure");
  });
});

describe("no raw HTML", () => {
  it("flags a tag or a script", () => {
    expect(flags("Hello <b>world</b>")).toContain("html");
    expect(flags("<script>alert(1)</script>")).toContain("html");
    expect(flags('<img src="x" onerror="y()">')).toContain("html");
  });
  it("accepts a comparison written with words, and Markdown angle brackets that are not tags", () => {
    expect(flags("Use 5 < 6 and 7 > 3 as an example.")).toEqual([]);
  });
});

it("reports the line of each problem", () => {
  const out = checkChapterText("fine\nbad@gmail.com\nfine");
  expect(out[0]).toMatchObject({ rule: "email", line: 2 });
});
