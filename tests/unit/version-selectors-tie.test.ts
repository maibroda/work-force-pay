import { describe, expect, it } from "vitest";
import { ruleOn } from "@/lib/billing-rules";
import { ruleInForceOn } from "@/lib/minimum-wage";
import { resolveSetting } from "@/lib/paid-days";
import { compensationTypeOn } from "@/lib/payroll/hourly-rates";
import { rateOn } from "@/lib/tax-engine";

/**
 * docs/plans/version-tables-ties.md, answer 1 (founder, 2026-12-18): if two versions are in force on the same day, the one that STARTED later applies; on the same start date the one ENTERED last;
 * if they were entered at the same moment, the higher id. It never depends on the order the rows were handed over in. The application refuses to enter such a pair, so these tests hand over rows directly,
 * as a seed script, a migration or two people entering at the same moment could. Invented values only.
 */
const at = (iso: string) => new Date(`${iso}T00:00:00Z`);
const moment = (iso: string) => new Date(iso);
const DAY = at("2027-03-15");

interface Spec {
  /** A row that starts on `from` (YYYY-MM-DD), was entered at `entered` (ISO timestamp), has this id, and carries `mark`, the value the test reads back to tell the rows apart. */
  row: (mark: string, from: string, entered: string, id: string) => unknown;
  pick: (rows: unknown[]) => string | undefined | null;
}

const SPECS: Record<string, Spec> = {
  "VAT or withholding rate (rateOn)": {
    row: (mark, from, entered, id) => ({ ratePct: Number(mark), effectiveFrom: at(from), effectiveTo: null, status: "APPROVED", createdAt: moment(entered), id }),
    pick: (rows) => String(rateOn(rows as never, DAY)?.ratePct ?? ""),
  },
  "billing rule (ruleOn)": {
    row: (mark, from, entered, id) => ({ directPct: Number(mark), indirectPct: 100 - Number(mark), vatBase: "INDIRECT", whtBase: "FULL", effectiveFrom: at(from), effectiveTo: null, status: "APPROVED", createdAt: moment(entered), id }),
    pick: (rows) => String((ruleOn(rows as never, DAY) as { directPct: number } | null)?.directPct ?? ""),
  },
  "minimum wage version (ruleInForceOn)": {
    row: (mark, from, entered, id) => ({ mark, effectiveFrom: from, effectiveTo: null, enteredAt: entered, id }),
    pick: (rows) => (ruleInForceOn(rows as never, "2027-03-15") as { mark: string } | null)?.mark ?? "",
  },
  "paid-days basis (resolveSetting)": {
    row: (mark, from, entered, id) => ({ contractId: "C1", status: "APPROVED", setting: { basis: "WORKING_DAYS", excludePublicHolidays: false, workingDaysPerWeek: Number(mark) }, effectiveFrom: at(from), effectiveTo: null, createdAt: moment(entered), id }),
    pick: (rows) => String(resolveSetting(rows as never, "C1", DAY)?.workingDaysPerWeek ?? ""),
  },
  "how a person is paid (compensationTypeOn)": {
    // mark "6" stands for HOURLY, anything else for MONTHLY, so the two rows can be told apart
    row: (mark, from, entered, id) => ({ type: mark === "6" ? "HOURLY" : "MONTHLY", status: "APPROVED", effectiveFrom: at(from), createdAt: moment(entered), id }),
    pick: (rows) => (compensationTypeOn(rows as never, DAY) === "HOURLY" ? "6" : "5"),
  },
};

describe.each(Object.entries(SPECS))("%s: two versions in force on the same day", (_name, s) => {
  const earlierEntered = (id = "a") => s.row("5", "2027-01-01", "2026-12-01T09:00:00Z", id);
  const laterEntered = (id = "b") => s.row("6", "2027-01-01", "2026-12-10T09:00:00Z", id);

  it("the one entered last applies, whichever way round the rows are handed over", () => {
    expect(s.pick([earlierEntered(), laterEntered()])).toBe("6");
    expect(s.pick([laterEntered(), earlierEntered()])).toBe("6");
  });

  it("a later start still beats an earlier one, even when the earlier one was entered later", () => {
    const startsLater = s.row("5", "2027-02-01", "2026-11-01T09:00:00Z", "x");
    const startsEarlierButEnteredLater = s.row("6", "2027-01-01", "2026-12-20T09:00:00Z", "y");
    expect(s.pick([startsLater, startsEarlierButEnteredLater])).toBe("5");
    expect(s.pick([startsEarlierButEnteredLater, startsLater])).toBe("5");
  });

  it("entered at the same moment as well: the higher id applies, in either order", () => {
    const low = s.row("5", "2027-01-01", "2026-12-10T09:00:00Z", "aaa");
    const high = s.row("6", "2027-01-01", "2026-12-10T09:00:00Z", "zzz");
    expect(s.pick([low, high])).toBe("6");
    expect(s.pick([high, low])).toBe("6");
  });

  it("a single version is still the one that applies", () => {
    expect(s.pick([laterEntered()])).toBe("6");
  });
});
