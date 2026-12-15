import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { previewPaye, validatePayeSetup, type PayeSetupInput } from "@/lib/payroll/paye-setup";

/**
 * GUIDED FIRST PAYE SETUP, the pure part (docs/plans/first-paye-setup.md, slice 1). Every figure here is INVENTED for the test and is not a real tax schedule:
 * the code under test has no rates of its own.
 */
const good = (): PayeSetupInput => ({
  code: "TEST-PAYE",
  name: "Invented test schedule",
  version: "T1",
  legalBasis: "Invented test source, section 1",
  effectiveFrom: "2026-01-01",
  bands: [
    { lowerBound: 0, upperBound: 100_000, rate: 5 },
    { lowerBound: 100_000, upperBound: 300_000, rate: 10 },
    { lowerBound: 300_000, upperBound: null, rate: 20 },
  ],
  reliefs: [{ code: "FIXED1", name: "Invented fixed relief", type: "FIXED_ANNUAL", amount: 100_000 }],
  exemptions: [],
  payeDueDay: 10,
  annualReturnMonth: 3,
  annualReturnDay: 31,
  latePenaltyPct: 10,
});
const msgs = (i: PayeSetupInput, existing: Array<{ code: string; version: string }> = []) => validatePayeSetup(i, existing);
const has = (list: Array<{ field: string; message: string }>, re: RegExp) => list.some((x) => re.test(x.message));

describe("validating a PAYE schedule typed in by an administrator", () => {
  it("accepts a well-formed schedule with no errors and no warnings", () => {
    const r = msgs(good());
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it("needs a name, a code, a version and the legal basis", () => {
    const i = { ...good(), code: "", name: "", version: "", legalBasis: "" };
    const r = msgs(i);
    for (const f of ["code", "name", "version", "legalBasis"]) expect(r.errors.some((e) => e.field === f), f).toBe(true);
    expect(has(r.errors, /law, section, gazette or circular/)).toBe(true);
  });

  it("refuses an effective date that is not a real calendar day", () => {
    expect(msgs({ ...good(), effectiveFrom: "2026-02-30" }).errors.some((e) => e.field === "effectiveFrom")).toBe(true);
    expect(msgs({ ...good(), effectiveFrom: "" }).errors.some((e) => e.field === "effectiveFrom")).toBe(true);
  });

  it("refuses a version that already exists under the same code", () => {
    const r = msgs(good(), [{ code: "TEST-PAYE", version: "T1" }]);
    expect(has(r.errors, /already exists/)).toBe(true);
    expect(msgs(good(), [{ code: "OTHER", version: "T1" }]).errors).toEqual([]);
  });

  describe("bands", () => {
    it("needs at least one", () => {
      expect(has(msgs({ ...good(), bands: [] }).errors, /at least one band/i)).toBe(true);
    });
    it("must start at 0", () => {
      const b = good().bands;
      b[0] = { ...b[0], lowerBound: 10 };
      expect(has(msgs({ ...good(), bands: b }).errors, /first band must start at 0/i)).toBe(true);
    });
    it("must join up: a gap between two bands is named with both figures", () => {
      const b = good().bands;
      b[1] = { ...b[1], lowerBound: 120_000 };
      const r = msgs({ ...good(), bands: b });
      expect(has(r.errors, /gap.*100,000.*120,000/i)).toBe(true);
    });
    it("must join up: an overlap is named too", () => {
      const b = good().bands;
      b[1] = { ...b[1], lowerBound: 80_000 };
      expect(has(msgs({ ...good(), bands: b }).errors, /overlap.*100,000.*80,000/i)).toBe(true);
    });
    it("only the top band may have no upper limit, and the top band must have none", () => {
      const open = good().bands;
      open[0] = { ...open[0], upperBound: null };
      expect(has(msgs({ ...good(), bands: open }).errors, /only the top band/i)).toBe(true);
      const closed = good().bands;
      closed[2] = { ...closed[2], upperBound: 900_000 };
      expect(has(msgs({ ...good(), bands: closed }).errors, /top band must have no upper limit/i)).toBe(true);
    });
    it("an upper limit must be above its lower limit", () => {
      const b = good().bands;
      b[0] = { ...b[0], upperBound: 0 };
      expect(has(msgs({ ...good(), bands: b }).errors, /above its lower limit/i)).toBe(true);
    });
    it("a rate is from 0 to 100 with at most three decimals; money has at most two", () => {
      const rate = good().bands;
      rate[1] = { ...rate[1], rate: 101 };
      expect(has(msgs({ ...good(), bands: rate }).errors, /rate.*0 and 100/i)).toBe(true);
      const dec = good().bands;
      dec[1] = { ...dec[1], rate: 10.1234 };
      expect(has(msgs({ ...good(), bands: dec }).errors, /three decimal/i)).toBe(true);
      const kobo = good().bands;
      kobo[0] = { ...kobo[0], upperBound: 100_000.005 };
      expect(has(msgs({ ...good(), bands: kobo }).errors, /kobo/i)).toBe(true);
    });
    it("a rate that falls from one band to the next is a warning, not an error", () => {
      const b = good().bands;
      b[2] = { ...b[2], rate: 5 };
      const r = msgs({ ...good(), bands: b });
      expect(r.errors).toEqual([]);
      expect(has(r.warnings, /lower than the band before/i)).toBe(true);
    });
  });

  describe("reliefs", () => {
    const rel = (r: Partial<PayeSetupInput["reliefs"][number]>) => ({ ...good(), reliefs: [{ code: "R1", name: "Invented relief", type: "FIXED_ANNUAL" as const, amount: 1, ...r }] });
    it("a percent-of-gross relief needs a rate; a fixed relief needs an amount", () => {
      expect(has(msgs(rel({ type: "PERCENT_OF_GROSS", amount: null, rate: null })).errors, /needs a rate/i)).toBe(true);
      expect(has(msgs(rel({ type: "FIXED_ANNUAL", amount: null })).errors, /needs an amount/i)).toBe(true);
      expect(msgs(rel({ type: "PERCENT_OF_GROSS", rate: 10, amount: null })).errors).toEqual([]);
    });
    it("a percent-of-rent relief needs a rate, and a missing cap is a warning", () => {
      const r = msgs(rel({ type: "PERCENT_OF_RENT_CAPPED", rate: 20, amount: null, cap: null }));
      expect(r.errors).toEqual([]);
      expect(has(r.warnings, /no cap/i)).toBe(true);
      expect(has(msgs(rel({ type: "PERCENT_OF_RENT_CAPPED", rate: null, amount: null })).errors, /needs a rate/i)).toBe(true);
    });
    it("an NHF relief without a rate is a warning (it is used only when no NHF amount is deducted)", () => {
      const r = msgs(rel({ type: "NHF", amount: null, rate: null }));
      expect(r.errors).toEqual([]);
      expect(has(r.warnings, /NHF.*rate/i)).toBe(true);
    });
    it("pension and NHIS reliefs take their figure from the payroll, so a rate or amount typed is flagged as ignored", () => {
      expect(has(msgs(rel({ type: "EMPLOYEE_PENSION", amount: 5 })).warnings, /ignored/i)).toBe(true);
      expect(msgs(rel({ type: "NHIS", amount: null, rate: null })).warnings).toEqual([]);
    });
    it("codes are unique, ignoring case, and a cap cannot be negative", () => {
      const dup = { ...good(), reliefs: [{ code: "R1", name: "One", type: "NHIS" as const }, { code: "r1", name: "Two", type: "NHIS" as const }] };
      expect(has(msgs(dup).errors, /used twice/i)).toBe(true);
      expect(has(msgs(rel({ cap: -1 })).errors, /cap/i)).toBe(true);
    });
  });

  it("an exemption needs a description and a ceiling of 0 or more; codes are unique", () => {
    const e = (x: Partial<PayeSetupInput["exemptions"][number]>[]) => ({ ...good(), exemptions: x.map((v, n) => ({ code: `E${n}`, description: "Invented exemption", annualGrossCeiling: 1000, ...v })) });
    expect(msgs(e([{ annualGrossCeiling: -1 }])).errors.some((x) => x.field.startsWith("exemptions"))).toBe(true);
    expect(msgs(e([{ description: "x" }])).errors.some((x) => x.field.startsWith("exemptions"))).toBe(true);
    expect(has(msgs(e([{ code: "EX" }, { code: "ex" }])).errors, /used twice/i)).toBe(true);
    expect(msgs(e([{}])).errors).toEqual([]);
  });

  it("filing dates are checked as they are today; none set is a warning", () => {
    expect(msgs({ ...good(), payeDueDay: 31 }).errors.some((x) => x.field === "filing")).toBe(true);
    expect(msgs({ ...good(), annualReturnMonth: 2, annualReturnDay: 30 }).errors.some((x) => x.field === "filing")).toBe(true);
    const none = msgs({ ...good(), payeDueDay: null, annualReturnMonth: null, annualReturnDay: null, latePenaltyPct: null });
    expect(none.errors).toEqual([]);
    expect(has(none.warnings, /filing dates.*not set/i)).toBe(true);
  });
});

describe("previewing what a schedule does to a sample month", () => {
  const rule = (i = good()) => ({ code: i.code, version: i.version, bands: i.bands, reliefs: i.reliefs, exemptions: i.exemptions });
  it("works a month by the same exact function the payroll uses: relief, chargeable income, bands and PAYE", () => {
    // regular 50,000 a month = 600,000 a year; relief 100,000; chargeable 500,000
    // tax = 100,000 x 5% + 200,000 x 10% + 200,000 x 20% = 5,000 + 20,000 + 40,000 = 65,000 a year = 5,416.67 a month
    const p = previewPaye(rule(), { regularTaxable: 50_000, irregularTaxable: 0, employeePension: 0, basic: 30_000 });
    expect(p.exempt).toBe(false);
    expect(p.annualGross).toBe(600_000);
    expect(p.annualReliefs).toBe(100_000);
    expect(p.annualChargeable).toBe(500_000);
    expect(p.annualTax).toBe(65_000);
    expect(p.monthlyPaye).toBe(5_416.67);
    expect(p.reliefs).toEqual([{ code: "FIXED1", name: "Invented fixed relief", amount: 100_000 }]);
    expect(p.bandRows.map((b) => [b.from, b.to, b.rate, b.inBand])).toEqual([[0, 100_000, 5, 100_000], [100_000, 300_000, 10, 200_000], [300_000, null, 20, 200_000]]);
  });
  it("taxes one-off income at the top band it reaches, on top of the year's regular income", () => {
    // one-off 120,000 on top of 500,000 chargeable: 620,000 -> tax 5,000 + 20,000 + 320,000 x 20% = 89,000; one-off tax = 89,000 - 65,000 = 24,000
    // monthly = 65,000 / 12 + 24,000 = 5,416.67 + 24,000 = 29,416.67
    const p = previewPaye(rule(), { regularTaxable: 50_000, irregularTaxable: 120_000, employeePension: 0, basic: 30_000 });
    expect(p.annualTax).toBe(89_000);
    expect(p.monthlyPaye).toBe(29_416.67);
  });
  it("a percent-of-gross relief and an employee pension relief come out of the sample", () => {
    const i = good();
    i.reliefs = [{ code: "PCT", name: "Invented percent", type: "PERCENT_OF_GROSS", rate: 10 }, { code: "PEN", name: "Pension", type: "EMPLOYEE_PENSION" }];
    const p = previewPaye(rule(i), { regularTaxable: 50_000, irregularTaxable: 0, employeePension: 4_000, basic: 30_000 });
    expect(p.reliefs).toEqual([{ code: "PCT", name: "Invented percent", amount: 60_000 }, { code: "PEN", name: "Pension", amount: 48_000 }]);
    expect(p.annualChargeable).toBe(492_000);
  });
  it("an exemption ceiling makes the sample exempt, naming the exemption", () => {
    const i = good();
    i.exemptions = [{ code: "LOW", description: "Invented low-income exemption", annualGrossCeiling: 360_000 }];
    const p = previewPaye(rule(i), { regularTaxable: 25_000, irregularTaxable: 0, employeePension: 0, basic: 10_000 });
    expect(p.exempt).toBe(true);
    expect(p.exemptionCode).toBe("LOW");
    expect(p.monthlyPaye).toBe(0);
  });
  it("refuses a sample with a negative figure or more than two decimals", () => {
    expect(() => previewPaye(rule(), { regularTaxable: -1, irregularTaxable: 0, employeePension: 0, basic: 0 })).toThrow();
    expect(() => previewPaye(rule(), { regularTaxable: 100.005, irregularTaxable: 0, employeePension: 0, basic: 0 })).toThrow();
  });
});

describe("no tax figure is built into the application", () => {
  it("the seed schedule constant is used by the seed and the tests only, never by application code", () => {
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : []; });
    const users = walk("src").filter((p) => readFileSync(p, "utf8").includes("NTA_2025_BANDS")).map((p) => p.replace(/\\/g, "/"));
    expect(users).toEqual(["src/lib/payroll/paye.ts"]);
  });
});

import { parseBandLines, parseExemptionLines, parseReliefLines } from "@/lib/payroll/paye-setup";

describe("reading the lines an administrator types", () => {
  it("bands: lower, upper, rate; a blank upper limit is the top band; blank lines are ignored", () => {
    const r = parseBandLines("0,100000,5\n\n100000,300000,10\n300000,,20\n");
    expect(r.problems).toEqual([]);
    expect(r.value).toEqual([{ lowerBound: 0, upperBound: 100000, rate: 5 }, { lowerBound: 100000, upperBound: 300000, rate: 10 }, { lowerBound: 300000, upperBound: null, rate: 20 }]);
  });
  it("bands: a line that is not three numbers is named by its number, and is not guessed at", () => {
    const r = parseBandLines("0,100000,5\n100000,abc,10\n300000,20");
    expect(r.value).toHaveLength(1);
    expect(r.problems.map((p) => p.message.slice(0, 20))).toEqual(["Bands, line 2: write", "Bands, line 3: write"]);
  });
  it("bands: a blank lower limit or rate is a problem, not zero", () => {
    expect(parseBandLines(",100,5").problems).toHaveLength(1);
    expect(parseBandLines("0,100,").problems).toHaveLength(1);
  });
  it("reliefs: code, name, kind, rate, amount, cap; blanks are allowed after the kind", () => {
    const r = parseReliefLines("PCT, Invented percent, percent_of_gross, 10\nFIX, Invented fixed, FIXED_ANNUAL,, 5000\nPEN, Pension, EMPLOYEE_PENSION\nRENT, Rent, PERCENT_OF_RENT_CAPPED, 20,, 500000");
    expect(r.problems).toEqual([]);
    expect(r.value).toEqual([
      { code: "PCT", name: "Invented percent", type: "PERCENT_OF_GROSS", rate: 10, amount: null, cap: null },
      { code: "FIX", name: "Invented fixed", type: "FIXED_ANNUAL", rate: null, amount: 5000, cap: null },
      { code: "PEN", name: "Pension", type: "EMPLOYEE_PENSION", rate: null, amount: null, cap: null },
      { code: "RENT", name: "Rent", type: "PERCENT_OF_RENT_CAPPED", rate: 20, amount: null, cap: 500000 },
    ]);
  });
  it("reliefs: an unknown kind or a bad number is named by its line", () => {
    const r = parseReliefLines("X1, Name, MADE_UP_KIND\nX2, Name, FIXED_ANNUAL,, abc");
    expect(r.value).toEqual([]);
    expect(r.problems).toHaveLength(2);
    expect(r.problems[0].message).toMatch(/line 1.*PERCENT_OF_GROSS/);
  });
  it("exemptions: code, description (commas allowed), ceiling", () => {
    const r = parseExemptionLines("LOW, Invented, low income exemption, 360000");
    expect(r.problems).toEqual([]);
    expect(r.value).toEqual([{ code: "LOW", description: "Invented, low income exemption", annualGrossCeiling: 360000 }]);
    expect(parseExemptionLines("LOW, Only two").problems).toHaveLength(1);
    expect(parseExemptionLines("LOW, Desc, abc").problems).toHaveLength(1);
  });
});
