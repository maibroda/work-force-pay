import { describe, expect, it } from "vitest";
import { can, ROLE_PERMISSIONS, type Role } from "@/lib/auth/permissions";
import { asKobo, type Kobo } from "@/lib/money-exact";
import {
  CRITICAL_CATEGORIES,
  FOLLOW_UP_WORKING_DAYS,
  followUpDueDate,
  isMaterial,
  MATERIALITY_FLOOR_KOBO,
  materialityThreshold,
  tieOutGap,
  WAIVER_ITEM_CATEGORIES,
  waiverProblems,
} from "@/lib/payroll/reconciliation-waiver";

/**
 * Payroll governance step 4a: the reconciliation waiver, as pure rules. A waiver is a controlled exception to the three-way tie-out: it never makes a payroll Reconciled.
 * Materiality (the founder's decision of 2026-12-10): the GREATER of N10,000 or 0.1% of the net payroll. Related discrepancies are added together. A material one must be
 * investigated and explained before a waiver; a critical one blocks the waiver. Every amount is whole kobo. Invented figures only.
 */
const K = (naira: number) => asKobo(Math.round(naira * 100));

describe("materiality: the greater of N10,000 or 0.1% of the net payroll", () => {
  it("is N10,000 for a small payroll", () => {
    expect(MATERIALITY_FLOOR_KOBO).toBe(1_000_000);
    expect(materialityThreshold(K(200_000))).toBe(1_000_000); // 0.1% is N200
    expect(materialityThreshold(K(0))).toBe(1_000_000);
  });

  it("is 0.1% of a large payroll", () => {
    expect(materialityThreshold(K(50_000_000))).toBe(K(50_000)); // 0.1% of N50m is N50,000
    expect(materialityThreshold(K(10_000_000))).toBe(1_000_000); // exactly N10,000 either way
  });

  it("rounds half up to the kobo, once", () => {
    // N10,000,005.00 is 1,000,000,500 kobo; a thousandth is 1,000,000.5 kobo, which rounds up
    expect(materialityThreshold(1_000_000_500 as Kobo)).toBe(1_000_001);
    expect(materialityThreshold(1_000_000_499 as Kobo)).toBe(1_000_000);
  });

  it("calls a difference material when it reaches the threshold, not only when it passes it", () => {
    expect(isMaterial(K(9_999.99), K(10_000))).toBe(false);
    expect(isMaterial(K(10_000), K(10_000))).toBe(true);
    expect(isMaterial(K(10_000.01), K(10_000))).toBe(true);
  });
});

describe("the gap between the figures", () => {
  it("is the widest distance between the figures that exist, so related differences are counted once", () => {
    expect(tieOutGap({ payslips: K(100), ledger: K(100), bank: K(95) })).toBe(K(5));
    // three different figures: the gap is the full spread, not the sum of the three pairwise differences (which would be 10)
    expect(tieOutGap({ payslips: K(100), ledger: K(97), bank: K(95) })).toBe(K(5));
  });

  it("ignores a missing figure and is zero with fewer than two figures", () => {
    expect(tieOutGap({ payslips: K(100), ledger: null, bank: K(98) })).toBe(K(2));
    expect(tieOutGap({ payslips: K(100), ledger: null, bank: null })).toBe(0);
    expect(tieOutGap({ payslips: K(100), ledger: K(100), bank: K(100) })).toBe(0);
  });
});

describe("the critical categories", () => {
  it("are the five the founder named, fixed centrally: they are constants, not a company setting", () => {
    expect([...CRITICAL_CATEGORIES.map((c) => c.code)].sort()).toEqual(["DUPLICATE_PAYMENT", "PAYROLL_DATA_MANIPULATION", "SUSPECTED_FRAUD", "UNAUTHORISED_BANKING_CHANGE", "UNEXPLAINED_PAYMENT_DISCREPANCY"]);
    for (const c of CRITICAL_CATEGORIES) expect(c.label.length).toBeGreaterThan(5);
  });

  it("are never offered as an ordinary outstanding item on a waiver", () => {
    const critical = new Set<string>(CRITICAL_CATEGORIES.map((c) => c.code));
    for (const c of WAIVER_ITEM_CATEGORIES) expect(critical.has(c.code)).toBe(false);
  });
});

const base = {
  reason: "Two salaries were returned by the bank and will be re-paid next week.",
  investigation: "",
  items: [{ category: "RETURNED_PAYMENT", amountKobo: K(250), note: "Returned: account closed" }],
  gap: K(250),
  threshold: K(10_000),
  missingFigures: [] as string[],
  openCriticalFindings: 0,
};

describe("when a waiver may be requested", () => {
  it("accepts a small difference that the outstanding items explain in full", () => {
    expect(waiverProblems(base)).toEqual([]);
  });

  it("needs a reason", () => {
    expect(waiverProblems({ ...base, reason: "  " }).join(" ")).toMatch(/reason/i);
  });

  it("needs at least one outstanding item when the figures differ", () => {
    expect(waiverProblems({ ...base, items: [] }).join(" ")).toMatch(/outstanding item/i);
  });

  it("needs no item when the only thing outstanding is a figure that does not exist yet, but still needs the reason", () => {
    const only = { ...base, items: [], gap: 0 as Kobo, missingFigures: ["bank"] };
    expect(waiverProblems(only)).toEqual([]);
    expect(waiverProblems({ ...only, reason: "" }).join(" ")).toMatch(/reason/i);
  });

  it("refuses an item that is not a positive whole amount, or whose category is not an ordinary one", () => {
    expect(waiverProblems({ ...base, items: [{ category: "RETURNED_PAYMENT", amountKobo: 0 as Kobo, note: "" }] }).join(" ")).toMatch(/above zero/i);
    expect(waiverProblems({ ...base, items: [{ category: "TELEPORTED", amountKobo: K(250), note: "" }] }).join(" ")).toMatch(/not a category/i);
  });

  it("refuses a critical category as an item: it has to be raised as a finding and resolved", () => {
    const p = waiverProblems({ ...base, items: [{ category: "SUSPECTED_FRAUD", amountKobo: K(250), note: "" }] }).join(" ");
    expect(p).toMatch(/critical/i);
    expect(p).toMatch(/finding/i);
  });

  it("refuses while a critical finding is open", () => {
    expect(waiverProblems({ ...base, openCriticalFindings: 1 }).join(" ")).toMatch(/critical finding/i);
  });

  it("refuses items that add up to more than the difference, adding every item together", () => {
    const items = [
      { category: "RETURNED_PAYMENT", amountKobo: K(200), note: "" },
      { category: "BANK_CHARGE", amountKobo: K(100), note: "" },
    ];
    expect(waiverProblems({ ...base, items, gap: K(250) }).join(" ")).toMatch(/more than the difference/i);
    expect(waiverProblems({ ...base, items, gap: K(300) })).toEqual([]);
  });

  it("allows a small unexplained part, and refuses an unexplained part that is material", () => {
    expect(waiverProblems({ ...base, items: [{ category: "BANK_CHARGE", amountKobo: K(50), note: "" }], gap: K(250) })).toEqual([]); // N200 unexplained, under N10,000
    const big = { ...base, gap: K(30_000), items: [{ category: "BANK_CHARGE", amountKobo: K(15_000), note: "" }], investigation: "Checked the bank statement." };
    expect(waiverProblems(big).join(" ")).toMatch(/unexplained/i); // N15,000 unexplained is material
  });

  it("makes a material difference be investigated first: written findings are required, and every item is described", () => {
    const material = { ...base, gap: K(30_000), items: [{ category: "PAYMENT_IN_TRANSIT", amountKobo: K(30_000), note: "" }] };
    const p = waiverProblems(material).join(" ");
    expect(p).toMatch(/investigat/i);
    expect(p).toMatch(/describe/i);
    expect(
      waiverProblems({ ...material, investigation: "Phoned the bank: transfer released, clears on Monday.", items: [{ category: "PAYMENT_IN_TRANSIT", amountKobo: K(30_000), note: "Transfer in transit" }] }),
    ).toEqual([]);
  });

  it("reports every problem at once", () => {
    expect(waiverProblems({ ...base, reason: "", items: [], openCriticalFindings: 2 }).length).toBeGreaterThanOrEqual(3);
  });
});

describe("the follow-up", () => {
  it("is due ten working days after the approval (my proposal: the founder did not give a number)", () => {
    expect(FOLLOW_UP_WORKING_DAYS).toBe(10);
    expect(followUpDueDate("2026-07-06")).toBe("2026-07-20");
  });
});

describe("who holds the waiver and finding permissions", () => {
  const holders = (p: Parameters<typeof can>[1]) => (Object.keys(ROLE_PERMISSIONS) as Role[]).filter((r) => can(r, p)).sort();
  it("lets the Company Administrator, Finance and the Payroll Administrator request, approve and resolve; not the platform administrator, HR or the auditor", () => {
    expect(holders("reconciliation.waiver")).toEqual(["COMPANY_ADMIN", "FINANCE", "PAYROLL_ADMIN"]);
  });
  it("lets the same people, and the platform administrator, raise a critical finding (raising only ever blocks)", () => {
    expect(holders("reconciliation.finding.raise")).toEqual(["COMPANY_ADMIN", "FINANCE", "PAYROLL_ADMIN", "SUPER_ADMIN"]);
  });
});
