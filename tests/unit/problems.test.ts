import { describe, expect, it } from "vitest";
import { GROUP_ORDER, GROUP_TITLE, arrange, countText, headline, titleForCode, withoutRepeats, type ProblemRow } from "@/lib/problems";

/** The Problems page's pure rules (docs/plans/problems-page.md): which group a problem sits in is decided by its source; here only the ordering, the hiding of repeats and the wording. */
const row = (o: Partial<ProblemRow> & { key: string }): ProblemRow => ({
  source: "PEOPLE_CHECK",
  group: "BLOCKS_PAYROLL",
  severity: "CRITICAL",
  code: "X",
  title: "A problem",
  detail: "",
  count: 1,
  unit: "person",
  fixHref: "/employees",
  fixLabel: "Open",
  ...o,
});

describe("the order of the page", () => {
  it("lists groups blocks payroll, blocks invoicing, blocks sign-off, worth a look, and leaves out empty ones", () => {
    expect(GROUP_ORDER).toEqual(["BLOCKS_PAYROLL", "BLOCKS_INVOICING", "BLOCKS_SIGN_OFF", "WORTH_A_LOOK"]);
    for (const g of GROUP_ORDER) expect(GROUP_TITLE[g].trim()).not.toBe("");
    const out = arrange([row({ key: "a", group: "WORTH_A_LOOK", severity: "INFO" }), row({ key: "b", group: "BLOCKS_SIGN_OFF" })]);
    expect(out.map((g) => g.group)).toEqual(["BLOCKS_SIGN_OFF", "WORTH_A_LOOK"]);
    expect(arrange([])).toEqual([]);
  });

  it("sorts inside a group by severity, then by how many are affected, then by title", () => {
    const out = arrange([
      row({ key: "w9", severity: "WARNING", count: 9, title: "Z" }),
      row({ key: "c1", severity: "CRITICAL", count: 1, title: "B" }),
      row({ key: "c5", severity: "CRITICAL", count: 5, title: "C" }),
      row({ key: "c5a", severity: "CRITICAL", count: 5, title: "A" }),
      row({ key: "i", severity: "INFO", count: 99, title: "A" }),
    ]);
    expect(out[0].rows.map((r) => r.key)).toEqual(["c5a", "c5", "c1", "w9", "i"]);
  });

  it("gives the same page whatever order the sources return their rows in", () => {
    const rows = [row({ key: "1", count: 2 }), row({ key: "2", count: 2, title: "B" }), row({ key: "3", severity: "WARNING" }), row({ key: "4", group: "BLOCKS_INVOICING", source: "INVOICING" })];
    const a = arrange(rows).map((g) => g.rows.map((r) => r.key));
    const b = arrange([...rows].reverse()).map((g) => g.rows.map((r) => r.key));
    expect(b).toEqual(a);
  });
});

describe("a fault the run already reports is shown once", () => {
  const people = (key: string, code: string, scope: string) => row({ key, code, scope, source: "PEOPLE_CHECK" });
  const run = (key: string, code: string, scope: string) => row({ key, code, scope, source: "RUN_FINDING" });

  it("drops a People-check row when a run finding of the same code exists for the same period", () => {
    const out = withoutRepeats([people("p1", "BANK_MISSING", "P1"), people("p2", "NO_DEPLOYMENT", "P1")], [run("r1", "BANK_MISSING", "P1")]);
    expect(out.map((r) => r.key)).toEqual(["p2"]);
  });

  it("keeps it when the run finding is for another period, or another code", () => {
    const out = withoutRepeats([people("p1", "BANK_MISSING", "P1")], [run("r1", "BANK_MISSING", "P2"), run("r2", "BANK_INVALID", "P1")]);
    expect(out.map((r) => r.key)).toEqual(["p1"]);
  });

  it("never drops a row that has no period to compare, and never touches the run rows", () => {
    const noScope = row({ key: "p0", code: "BANK_MISSING", source: "PEOPLE_CHECK" });
    expect(withoutRepeats([noScope], [run("r1", "BANK_MISSING", "P1")]).map((r) => r.key)).toEqual(["p0"]);
    const runs = [run("r1", "BANK_MISSING", "P1")];
    withoutRepeats([people("p1", "BANK_MISSING", "P1")], runs);
    expect(runs).toHaveLength(1);
  });
});

describe("the title of a fault", () => {
  it("is fixed wording for the common codes, with no name or number in it", () => {
    expect(titleForCode("BANK_MISSING")).toBe("No bank account");
    expect(titleForCode("DUPLICATE_BANK_ACCOUNT")).toBe("The same bank account is on more than one person");
    expect(titleForCode("WORK_AFTER_EXIT")).toBe("Work recorded after the person left");
    expect(titleForCode("PAY_RATE_ENDING")).toBe("A personal pay rate is about to end");
    expect(titleForCode("OVERTIME_PENDING")).toBe("Overtime waiting for approval");
  });
  it("turns any other code into plain words", () => {
    expect(titleForCode("NO_RATE")).toBe("No rate");
    expect(titleForCode("NEGATIVE_NET_PAY")).toBe("Negative net pay");
    expect(titleForCode("x")).toBe("X");
    expect(titleForCode("")).toBe("A payroll finding");
  });
});

describe("the words", () => {
  it("counts in the singular and the plural", () => {
    expect(countText(row({ key: "a", count: 1, unit: "person" }))).toBe("1 person");
    expect(countText(row({ key: "a", count: 30, unit: "person" }))).toBe("30 people");
    expect(countText(row({ key: "a", count: 2, unit: "payroll" }))).toBe("2 payrolls");
    expect(countText(row({ key: "a", count: 1, unit: "rule book" }))).toBe("1 rule book");
  });

  it("says nothing is blocking when the page is empty", () => {
    expect(headline([])).toBe("Nothing is blocking your payroll or invoices.");
  });

  it("names what blocks payroll first, in the singular and plural", () => {
    expect(headline(arrange([row({ key: "a" })]))).toBe("1 problem blocks the next payroll.");
    expect(headline(arrange([row({ key: "a" }), row({ key: "b" }), row({ key: "c", group: "BLOCKS_SIGN_OFF" })]))).toBe("2 problems block the next payroll.");
  });

  it("falls back to invoicing, then sign-off, then the rest, when payroll itself is clear", () => {
    expect(headline(arrange([row({ key: "a", group: "BLOCKS_INVOICING" })]))).toBe("1 problem blocks invoicing.");
    expect(headline(arrange([row({ key: "a", group: "BLOCKS_SIGN_OFF" }), row({ key: "b", group: "BLOCKS_SIGN_OFF" })]))).toBe("2 problems block sign-off.");
    expect(headline(arrange([row({ key: "a", group: "WORTH_A_LOOK", severity: "INFO" })]))).toBe("Nothing blocks payroll or invoices. 1 thing is worth a look.");
    expect(headline(arrange([row({ key: "a", group: "WORTH_A_LOOK" }), row({ key: "b", group: "WORTH_A_LOOK" })]))).toBe("Nothing blocks payroll or invoices. 2 things are worth a look.");
  });
});
