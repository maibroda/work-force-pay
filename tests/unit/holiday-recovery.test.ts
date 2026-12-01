import { describe, expect, it } from "vitest";
import { asKobo, MoneyError, type Kobo } from "@/lib/money-exact";
import { planRecovery, recoveryTake } from "@/lib/payroll/holiday-recovery";

/**
 * Hourly pay, the late-holiday adjustment, PIECE C1 (docs/plans/hourly-holiday-recovery-plan.md; the founder's answers of 2026-11-23): how much of an overpayment of holiday pay ONE payroll may recover. Pure arithmetic in whole kobo,
 * rounded half up once. A payroll takes the SMALLEST of: what is still owed; the room under the cap (33.33% of the payroll's total earnings, less the other deductions already in it, the same measure as the existing warning); and the room
 * that keeps net pay at zero or above after PAYE, pension, NHF and the other deductions. The rest stays owed for the next payroll. All figures here are invented. `n` writes naira as kobo.
 */
const n = (naira: number): Kobo => asKobo(Math.round(naira * 100));
const base = { totalEarningsKobo: n(100_000), capPct: "33.33", otherDeductionsKobo: n(5_000), statutoryKobo: n(20_000) };

describe("how much a payroll may recover", () => {
  it("takes all of a small balance when it fits under both limits (worked example: earnings 100,000.00, cap 33,330.00, other deductions 5,000.00, PAYE+pension+NHF 20,000.00, owed 4,000.00)", () => {
    const r = recoveryTake({ ...base, owedKobo: n(4_000) });
    expect(r.capKobo).toBe(n(33_330));
    expect(r.capRoomKobo).toBe(n(28_330)); // 33,330.00 less the 5,000.00 already deducted
    expect(r.netRoomKobo).toBe(n(75_000)); // 100,000.00 less 20,000.00 and 5,000.00
    expect([r.takenKobo, r.remainingKobo, r.limitedBy]).toEqual([n(4_000), 0, "NONE"]);
  });

  it("stops at the cap and leaves the rest owed (owed 40,000.00: takes 28,330.00, 11,670.00 carried forward)", () => {
    const r = recoveryTake({ ...base, owedKobo: n(40_000) });
    expect([r.takenKobo, r.remainingKobo, r.limitedBy]).toEqual([n(28_330), n(11_670), "CAP"]);
  });

  it("takes nothing when the other deductions already use the whole cap (or more)", () => {
    expect(recoveryTake({ ...base, otherDeductionsKobo: n(33_330), owedKobo: n(1_000) })).toMatchObject({ takenKobo: 0, remainingKobo: n(1_000), capRoomKobo: 0, limitedBy: "CAP" });
    expect(recoveryTake({ ...base, otherDeductionsKobo: n(40_000), owedKobo: n(1_000) })).toMatchObject({ takenKobo: 0, capRoomKobo: 0, limitedBy: "CAP" }); // the room is never negative
  });

  it("never takes net pay below zero: when little is left after PAYE, pension and the other deductions the room is that little (earnings 20,000.00, PAYE+pension+NHF 18,000.00: room 2,000.00 although the cap would allow 6,666.00)", () => {
    const r = recoveryTake({ totalEarningsKobo: n(20_000), capPct: "33.33", otherDeductionsKobo: 0 as Kobo, statutoryKobo: n(18_000), owedKobo: n(5_000) });
    expect(r.capRoomKobo).toBe(n(6_666));
    expect(r.netRoomKobo).toBe(n(2_000));
    expect([r.takenKobo, r.remainingKobo, r.limitedBy]).toEqual([n(2_000), n(3_000), "NET_PAY"]);
  });

  it("takes nothing, and never goes negative, when the payroll has no room at all (PAYE, pension, NHF and deductions already take everything)", () => {
    const r = recoveryTake({ totalEarningsKobo: n(10_000), capPct: "33.33", otherDeductionsKobo: n(2_000), statutoryKobo: n(9_000), owedKobo: n(500) });
    expect([r.takenKobo, r.netRoomKobo, r.remainingKobo]).toEqual([0, 0, n(500)]);
  });

  it("rounds the cap half up to the kobo, once (33.33% of 100,000.05 is 33,330.016665, so 33,330.02)", () => {
    const r = recoveryTake({ ...base, totalEarningsKobo: asKobo(10_000_005), otherDeductionsKobo: 0 as Kobo, owedKobo: n(1_000_000) });
    expect(r.capKobo).toBe(asKobo(3_333_002));
    expect(r.takenKobo).toBe(asKobo(3_333_002));
  });

  it("a cap of 0% takes nothing; a cap of 100% is limited only by net pay", () => {
    expect(recoveryTake({ ...base, capPct: "0", owedKobo: n(1_000) })).toMatchObject({ takenKobo: 0, limitedBy: "CAP" });
    const all = recoveryTake({ ...base, capPct: "100", otherDeductionsKobo: 0 as Kobo, owedKobo: n(90_000) });
    expect([all.takenKobo, all.remainingKobo, all.limitedBy]).toEqual([n(80_000), n(10_000), "NET_PAY"]);
  });

  it("nothing owed takes nothing (not an error); no earnings takes nothing", () => {
    expect(recoveryTake({ ...base, owedKobo: 0 as Kobo })).toMatchObject({ takenKobo: 0, remainingKobo: 0, limitedBy: "NONE" });
    expect(recoveryTake({ ...base, totalEarningsKobo: 0 as Kobo, otherDeductionsKobo: 0 as Kobo, statutoryKobo: 0 as Kobo, owedKobo: n(1_000) })).toMatchObject({ takenKobo: 0, remainingKobo: n(1_000) });
  });

  it("refuses figures that cannot be right: a negative amount owed, a negative earnings or deduction, a cap above 100% or not a percentage", () => {
    expect(() => recoveryTake({ ...base, owedKobo: -1 as Kobo })).toThrow(MoneyError);
    expect(() => recoveryTake({ ...base, totalEarningsKobo: -1 as Kobo, owedKobo: n(1) })).toThrow(MoneyError);
    expect(() => recoveryTake({ ...base, otherDeductionsKobo: -1 as Kobo, owedKobo: n(1) })).toThrow(MoneyError);
    expect(() => recoveryTake({ ...base, statutoryKobo: -1 as Kobo, owedKobo: n(1) })).toThrow(MoneyError);
    expect(() => recoveryTake({ ...base, capPct: "100.01", owedKobo: n(1) })).toThrow(MoneyError);
    expect(() => recoveryTake({ ...base, capPct: "abc", owedKobo: n(1) })).toThrow(MoneyError);
  });

  it("always holds, over a grid of figures: taken + remaining = owed; taken is never negative and never more than owed, the cap room or the net-pay room; and net pay after the recovery is never negative", () => {
    for (const earnings of [0, 1, 99, 20_000, 100_000.05, 250_000]) for (const other of [0, 0.01, 5_000, 90_000]) for (const statutory of [0, 18_000, 120_000]) for (const owed of [0, 0.01, 1_000, 40_000, 1_000_000]) for (const cap of ["0", "10", "33.33", "100"]) {
      const input = { totalEarningsKobo: n(earnings), otherDeductionsKobo: n(other), statutoryKobo: n(statutory), owedKobo: n(owed), capPct: cap };
      const r = recoveryTake(input);
      expect(r.takenKobo + r.remainingKobo).toBe(input.owedKobo);
      expect(r.takenKobo).toBeGreaterThanOrEqual(0);
      expect(r.takenKobo).toBeLessThanOrEqual(Math.min(input.owedKobo, r.capRoomKobo, r.netRoomKobo));
      expect(Number.isInteger(r.takenKobo)).toBe(true);
      // net pay after = earnings - statutory - other - taken is never negative, unless the deductions already in the payroll were more than the earnings (then nothing more is taken)
      const alreadyOver = input.statutoryKobo + input.otherDeductionsKobo > input.totalEarningsKobo;
      expect(alreadyOver ? r.takenKobo : input.totalEarningsKobo - input.statutoryKobo - input.otherDeductionsKobo - r.takenKobo).toBeGreaterThanOrEqual(0);
    }
  });
});

/**
 * Piece C2: a person with more than one overpayment shares ONE payroll's room. The oldest comes first; each takes what it can of what is left under the cap and net pay, and the next sees the others' cuts as deductions already in the payroll.
 */
describe("sharing one payroll's room between several adjustments (planRecovery)", () => {
  const room = { totalEarningsKobo: n(8_000), capPct: "33.33", otherDeductionsKobo: 0 as Kobo, statutoryKobo: n(640) }; // the cap is 2,666.40
  it("takes the first in full and the next up to what is left of the cap, and the cuts together never pass the cap (owed 2,000.00 then 3,000.00: takes 2,000.00 then 666.40)", () => {
    const cuts = planRecovery({ ...room, items: [{ id: "a", balanceKobo: n(2_000) }, { id: "b", balanceKobo: n(3_000) }] });
    expect(cuts.map((c) => [c.id, c.takenKobo, c.remainingKobo, c.limitedBy])).toEqual([["a", n(2_000), 0, "NONE"], ["b", asKobo(66_640), asKobo(233_360), "CAP"]]);
    expect(cuts.reduce((s, c) => s + c.takenKobo, 0)).toBe(asKobo(266_640));
  });

  it("keeps the order it is given, gives the later ones nothing once the room is used up, and still reports each balance", () => {
    const cuts = planRecovery({ ...room, items: [{ id: "x", balanceKobo: n(5_000) }, { id: "y", balanceKobo: n(100) }] });
    expect(cuts.map((c) => [c.id, c.takenKobo, c.remainingKobo])).toEqual([["x", asKobo(266_640), asKobo(233_360)], ["y", 0, n(100)]]);
  });

  it("other deductions already in the payroll come off the room first, and nothing is planned for nobody", () => {
    expect(planRecovery({ ...room, otherDeductionsKobo: n(2_000), items: [{ id: "a", balanceKobo: n(5_000) }] })[0]).toMatchObject({ takenKobo: asKobo(66_640), limitedBy: "CAP" });
    expect(planRecovery({ ...room, items: [] })).toEqual([]);
  });

  it("refuses a negative balance", () => {
    expect(() => planRecovery({ ...room, items: [{ id: "a", balanceKobo: -1 as Kobo }] })).toThrow(MoneyError);
  });
});
