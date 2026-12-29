import { describe, expect, it } from "vitest";
import { fingerprintOf, fingerprintProblem, releaseProblem, type PayableLine } from "@/lib/payroll/payment-fingerprint";
import { bankDetailProblem, holdReasonProblem, paymentExceptions, type CheckedLine } from "@/lib/payroll/payment-exceptions";
import { batchStateOf, canRetry, confirmsPaid, outcomeAllowed, paidOutsideAllowed, payAgainProblem, statementOutcome } from "@/lib/payroll/payment-outcome";
import { asKobo } from "@/lib/money-exact";

const line = (n: number, over: Partial<PayableLine> = {}): PayableLine => ({ recordId: `r${n}`, employeeId: `e${n}`, netKobo: asKobo(100_000 * n), bankName: "GTBank", accountKey: `key${n}`, ...over });
const checked = (n: number, over: Partial<CheckedLine> = {}): CheckedLine => ({ ...line(n), accountNumber: `01234567${String(n).padStart(2, "0")}`, ...over });

describe("the approved fingerprint", () => {
  const lines = [line(1), line(2), line(3)];
  it("counts the people and totals the net pay in kobo", () => {
    const f = fingerprintOf(lines);
    expect(f.count).toBe(3);
    expect(f.netKobo).toBe(600_000);
  });
  it("is the same whatever order the lines arrive in", () => {
    expect(fingerprintOf([...lines].reverse()).fingerprint).toBe(fingerprintOf(lines).fingerprint);
  });
  it("changes when a person, an amount, a bank or an account changes", () => {
    const base = fingerprintOf(lines).fingerprint;
    expect(fingerprintOf([line(1), line(2), line(3, { netKobo: asKobo(300_001) })]).fingerprint).not.toBe(base);
    expect(fingerprintOf([line(1), line(2), line(3, { accountKey: "other" })]).fingerprint).not.toBe(base);
    expect(fingerprintOf([line(1), line(2), line(3, { bankName: "Zenith Bank" })]).fingerprint).not.toBe(base);
    expect(fingerprintOf([line(1), line(2), line(3, { employeeId: "someone-else" })]).fingerprint).not.toBe(base);
    expect(fingerprintOf([line(1), line(2)]).fingerprint).not.toBe(base);
  });
  it("treats the bank name the way the bank list does: spacing and case do not matter", () => {
    expect(fingerprintOf([line(1, { bankName: "  gtbank " })]).fingerprint).toBe(fingerprintOf([line(1, { bankName: "GTBANK" })]).fingerprint);
  });
  it("is a hex digest that carries no account number", () => {
    const f = fingerprintOf([line(1, { accountKey: "secret-account-key" })]);
    expect(f.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(f.fingerprint).not.toContain("secret");
  });
  it("agrees with itself, and says what differs when it does not", () => {
    const a = fingerprintOf(lines);
    expect(fingerprintProblem(a, a)).toBeNull();
    expect(fingerprintProblem(a, fingerprintOf([line(1), line(2)]))).toMatch(/3 people were approved but 2 would be paid/);
    expect(fingerprintProblem(a, fingerprintOf([line(1), line(2), line(3, { netKobo: asKobo(310_000) })]))).toMatch(/approved net pay was ₦6,000\.00 but ₦6,100\.00/);
    expect(fingerprintProblem(a, fingerprintOf([line(1), line(2), line(3, { accountKey: "moved" })]))).toMatch(/lines changed after approval/);
  });
  it("compares the standing payments with the approved count and total at release", () => {
    const a = fingerprintOf(lines);
    expect(releaseProblem(a, { count: 3, netKobo: asKobo(600_000) })).toBeNull();
    expect(releaseProblem(a, { count: 4, netKobo: asKobo(600_000) })).toMatch(/3 people were approved but the payment batches hold 4/);
    expect(releaseProblem(a, { count: 3, netKobo: asKobo(600_001) })).toMatch(/batches total/);
  });
});

describe("payment exceptions", () => {
  it("finds nothing on a clean run", () => {
    expect(paymentExceptions([checked(1), checked(2), checked(3)])).toEqual([]);
  });
  it("finds the same employee on two payable lines", () => {
    const found = paymentExceptions([checked(1), checked(2, { employeeId: "e1", recordId: "r2" })]);
    expect(found.map((e) => e.category)).toEqual(["DUPLICATE_EMPLOYEE"]);
    expect(found[0]).toMatchObject({ severity: "CRITICAL", employeeIds: ["e1"], recordIds: ["r1", "r2"] });
  });
  it("finds one account number used by two different employees at the same bank", () => {
    const found = paymentExceptions([checked(1), checked(2, { accountKey: "key1" })]);
    expect(found.map((e) => e.category)).toEqual(["SHARED_ACCOUNT"]);
    expect(found[0].employeeIds).toEqual(["e1", "e2"]);
  });
  it("does not raise a shared account when the bank differs (the same number at two banks is two accounts)", () => {
    expect(paymentExceptions([checked(1), checked(2, { accountKey: "key1", bankName: "Zenith Bank" })])).toEqual([]);
  });
  it("does not raise a shared account for one person's two lines (that is the duplicate rule)", () => {
    const found = paymentExceptions([checked(1), checked(1, { recordId: "r9" })]);
    expect(found.map((e) => e.category)).toEqual(["DUPLICATE_EMPLOYEE"]);
  });
  it("finds a person with no usable bank details: none, not 10 digits, or no bank", () => {
    const found = paymentExceptions([checked(1, { accountNumber: null, accountKey: "" }), checked(2, { accountNumber: "12345" }), checked(3, { bankName: null }), checked(4)]);
    expect(found.map((e) => e.category)).toEqual(["NO_BANK_DETAILS", "NO_BANK_DETAILS", "NO_BANK_DETAILS"]);
    expect(found.map((e) => e.employeeIds[0]).sort()).toEqual(["e1", "e2", "e3"]);
  });
  it("gives the same problem the same key every time, so it is never raised twice", () => {
    const a = paymentExceptions([checked(2, { accountKey: "key1" }), checked(1)]);
    const b = paymentExceptions([checked(1), checked(2, { accountKey: "key1" })]);
    expect(a.map((e) => e.key)).toEqual(b.map((e) => e.key));
  });
  it("carries ids only: no account number, name or amount", () => {
    const text = JSON.stringify(paymentExceptions([checked(1), checked(2, { accountKey: "key1", accountNumber: "0123456701" })]));
    expect(text).not.toContain("0123456701");
    expect(text).not.toMatch(/netKobo|accountNumber|bankName/);
  });
  it("checks the shape of bank details the way the bank file does", () => {
    expect(bankDetailProblem("GTBank", "0123456789")).toBeNull();
    expect(bankDetailProblem("GTBank", "0123 456789")).toBeNull();
    expect(bankDetailProblem("GTBank", "")).toMatch(/No account number/);
    expect(bankDetailProblem("GTBank", "123")).toMatch(/not 10 digits/);
    expect(bankDetailProblem("  ", "0123456789")).toMatch(/No bank name/);
  });
  it("wants a real reason to release a hold", () => {
    expect(holdReasonProblem("")).toMatch(/at least/);
    expect(holdReasonProblem("short")).toMatch(/at least/);
    expect(holdReasonProblem("Joint account, HR letter on file")).toBeNull();
    expect(holdReasonProblem("x".repeat(1001))).toMatch(/too long/);
  });
});

describe("what happened to each payment", () => {
  it("lets a pending payment take any outcome, a failed one only be confirmed paid, and a paid or rejected one never change", () => {
    for (const o of ["PAID", "FAILED", "REJECTED"] as const) expect(outcomeAllowed("PENDING", o)).toBe(true);
    expect(outcomeAllowed("FAILED", "PAID")).toBe(true);
    expect(outcomeAllowed("FAILED", "REJECTED")).toBe(false);
    expect(outcomeAllowed("PAID", "FAILED")).toBe(false);
    expect(outcomeAllowed("REJECTED", "PAID")).toBe(false);
  });
  it("makes a batch PAID only when every payment is paid", () => {
    expect(batchStateOf(["PAID", "PAID"])).toBe("PAID");
    expect(batchStateOf(["PAID", "PENDING"])).toBe("PENDING");
    expect(batchStateOf(["PAID", "FAILED"])).toBe("FAILED");
    expect(batchStateOf(["REJECTED", "PAID"])).toBe("FAILED");
    expect(batchStateOf(["PENDING", "FAILED"])).toBe("PENDING"); // still waiting on one
    expect(batchStateOf([])).toBe("PENDING");
  });
  it("allows a retry for a failed payment only", () => {
    expect(canRetry("FAILED")).toBe(true);
    for (const s of ["PENDING", "PAID", "REJECTED"] as const) expect(canRetry(s)).toBe(false);
  });
  it("reads the status column of a bank statement", () => {
    expect(statementOutcome("paid")).toBe("PAID");
    expect(statementOutcome(" Successful ")).toBe("PAID");
    expect(statementOutcome("FAILED")).toBe("FAILED");
    expect(statementOutcome("returned")).toBe("REJECTED");
    expect(statementOutcome("")).toBeNull();
    expect(statementOutcome(undefined)).toBeNull();
    expect(statementOutcome("maybe")).toBe("UNKNOWN");
  });
});

describe("confirming a payment that is already paid (payroll controls P6)", () => {
  it("is only a paid payment given a paid outcome again: it adds evidence and changes no status", () => {
    expect(confirmsPaid("PAID", "PAID")).toBe(true);
    expect(confirmsPaid("PENDING", "PAID")).toBe(false);
    expect(confirmsPaid("FAILED", "PAID")).toBe(false);
    expect(confirmsPaid("PAID", "FAILED")).toBe(false);
    // a paid payment still cannot be changed to anything else
    expect(outcomeAllowed("PAID", "PAID")).toBe(false);
    expect(outcomeAllowed("PAID", "FAILED")).toBe(false);
  });
});

describe("paying a rejected payment again", () => {
  const old = { bankName: "GTBank", accountNumber: "0123456700", accountName: "STAFF NO1" };
  const fixed = { bankName: "GTBank", accountNumber: "0999000111", accountName: "STAFF NO1" };
  const ask = (over: Partial<Parameters<typeof payAgainProblem>[0]> = {}) => payAgainProblem({ rejected: old, current: fixed, approved: fixed, requesterIds: ["hr"], userId: "finance", ...over });

  it("is allowed once the details differ and are the ones last approved", () => {
    expect(ask()).toBeNull();
    for (const changed of [{ ...old, bankName: "UBA" }, { ...old, accountName: "STAFF NUMBER ONE" }]) expect(ask({ current: changed, approved: changed })).toBeNull();
  });
  it("is refused with nothing approved, with the old details, or with details changed since the approval", () => {
    expect(ask({ approved: null })).toMatch(/approved/);
    expect(ask({ current: old, approved: old })).toMatch(/approved/);
    expect(ask({ approved: { ...fixed, accountNumber: "0999000999" } })).toMatch(/approved/);
  });
  it("is refused to anyone who asked for a change to these details", () => {
    expect(ask({ userId: "hr" })).toMatch(/you asked for/i);
    expect(ask({ requesterIds: ["a", "finance"] })).toMatch(/you asked for/i);
  });
});

// docs/plans/returned-salary-payment.md
describe("a paid salary the bank sends back", () => {
  it("is the only new thing that may happen to a paid payment, and happens to no other", () => {
    expect(outcomeAllowed("PAID", "RETURNED")).toBe(true);
    for (const from of ["PENDING", "FAILED", "REJECTED", "RETURNED"] as const) expect(outcomeAllowed(from, "RETURNED")).toBe(false);
    for (const to of ["PAID", "FAILED", "REJECTED"] as const) expect(outcomeAllowed("RETURNED", to)).toBe(false);
  });

  it("may be settled outside the bank, is not tried again as it was, and leaves its batch not paid", () => {
    expect(paidOutsideAllowed("RETURNED")).toBe(true);
    expect(canRetry("RETURNED")).toBe(false);
    expect(batchStateOf(["PAID", "RETURNED"])).toBe("FAILED");
  });

  it("leaves a bank statement line marked RETURNED read as it was before", () => {
    expect(statementOutcome("RETURNED")).toBe("REJECTED");
  });
});
