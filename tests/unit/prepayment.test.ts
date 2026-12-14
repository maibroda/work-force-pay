import { describe, expect, it } from "vitest";
import { evidencedPaid, fileProblem, lineProblems, prePaymentCertifierProblem } from "@/lib/payroll/prepayment";
import { asKobo } from "@/lib/money-exact";

const slip = (id: string, n: number) => ({ recordId: id, netKobo: asKobo(n) });
const pay = (id: string, n: number) => ({ recordId: id, amountKobo: asKobo(n) });

describe("payslip lines against payments", () => {
  it("agree when every payslip has exactly one payment of the same amount", () => {
    expect(lineProblems([slip("a", 100), slip("b", 200)], [pay("b", 200), pay("a", 100)])).toEqual([]);
  });
  it("refuse a swapped line even when the totals are equal", () => {
    // two people paid 100 and 200 on the payslips, but the payments have them the other way round
    expect(lineProblems([slip("a", 100), slip("b", 200)], [pay("a", 200), pay("b", 100)])).toEqual(["2 lines differ between the payslip and the payment (an amount, or a person paid twice)."]);
  });
  it("refuse a payslip with no payment, and a payment with no payslip", () => {
    expect(lineProblems([slip("a", 100), slip("b", 200)], [pay("a", 100), pay("z", 200)])).toEqual(["1 payslip has no payment.", "1 payment has no payslip."]);
  });
  it("refuse a person paid twice", () => {
    expect(lineProblems([slip("a", 100)], [pay("a", 100), pay("a", 100)])).toHaveLength(1);
  });
  it("do not ask for a payment for someone with nothing to pay", () => {
    expect(lineProblems([slip("a", 100), slip("b", 0)], [pay("a", 100)])).toEqual([]);
  });
});

describe("the bank payment file against the payments", () => {
  const standing = { count: 3, totalKobo: asKobo(600) };
  it("agrees when the rows plus the people left out are every payment, to the kobo", () => {
    expect(fileProblem({ rows: 2, totalKobo: asKobo(400), leftOutCount: 1, leftOutKobo: asKobo(200) }, standing, true)).toBeNull();
    expect(fileProblem({ rows: 3, totalKobo: asKobo(600), leftOutCount: 0, leftOutKobo: asKobo(0) }, standing, true)).toBeNull();
  });
  it("refuses a missing person or a total a kobo out", () => {
    expect(fileProblem({ rows: 2, totalKobo: asKobo(400), leftOutCount: 0, leftOutKobo: asKobo(0) }, standing, true)).toMatch(/2 people plus 0 left out, but 3/);
    expect(fileProblem({ rows: 3, totalKobo: asKobo(599), leftOutCount: 0, leftOutKobo: asKobo(0) }, standing, true)).toMatch(/add up to 5\.99 but the payments total 6/);
  });
  it("is required only where the company pays by file", () => {
    expect(fileProblem(null, standing, true)).toMatch(/No bank payment file/);
    expect(fileProblem(null, standing, false)).toBeNull();
  });
});

describe("what proves a payment was paid", () => {
  it("is a bank statement line, or a manual mark that carries the bank's reference", () => {
    expect(evidencedPaid([{ outcome: "PAID", source: "BANK_STATEMENT", evidence: "" }])).toBe(true);
    expect(evidencedPaid([{ outcome: "PAID", source: "MANUAL", evidence: "GTB-77" }])).toBe(true);
  });
  it("is not 'the batch was marked paid', nor a manual mark with no reference", () => {
    expect(evidencedPaid([{ outcome: "PAID", source: "BATCH_RELEASE", evidence: "B-1" }])).toBe(false);
    expect(evidencedPaid([{ outcome: "PAID", source: "MANUAL", evidence: "  " }])).toBe(false);
  });
  it("counts a statement line or a reference that came AFTER the batch was released", () => {
    expect(evidencedPaid([{ outcome: "PAID", source: "BATCH_RELEASE", evidence: "B-1" }, { outcome: "PAID", source: "BANK_STATEMENT", evidence: "S-9" }])).toBe(true);
    expect(evidencedPaid([{ outcome: "PAID", source: "BATCH_RELEASE", evidence: "B-1" }, { outcome: "PAID", source: "MANUAL", evidence: "" }])).toBe(false);
  });
  it("looks at the latest outcome only, and needs one", () => {
    expect(evidencedPaid([])).toBe(false);
    expect(evidencedPaid([{ outcome: "PAID", source: "BANK_STATEMENT", evidence: "x" }, { outcome: "FAILED", source: "MANUAL", evidence: "" }])).toBe(false);
    expect(evidencedPaid([{ outcome: "FAILED", source: "MANUAL", evidence: "" }, { outcome: "PAID", source: "MANUAL", evidence: "REF-9" }])).toBe(true);
  });
});

describe("who may certify before payment", () => {
  const run = { preparedByUserIds: ["p1", "p2"], submittedByUserId: "s1", approvedByUserId: "a1" };
  it("is not the preparer, the submitter or the approver", () => {
    expect(prePaymentCertifierProblem("p2", run)).toMatch(/prepared/);
    expect(prePaymentCertifierProblem("s1", run)).toMatch(/submitted/);
    expect(prePaymentCertifierProblem("a1", run)).toMatch(/approved/);
  });
  it("is anyone else, including a reviewer", () => {
    expect(prePaymentCertifierProblem("reviewer", run)).toBeNull();
    expect(prePaymentCertifierProblem("x", { preparedByUserIds: [], submittedByUserId: null, approvedByUserId: null })).toBeNull();
  });
});
