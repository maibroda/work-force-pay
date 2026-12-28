import { describe, expect, it } from "vitest";
import { can } from "@/lib/auth/permissions";
import { QUEUES, queuesFor, shown, toItem, waitingText } from "@/lib/waiting";

/** What needs you (pure part): who is shown which queue, and how it reads. */
const keys = (role: Parameters<typeof can>[0], allowed: (h: string) => boolean = () => true) => queuesFor({ can: (p) => can(role, p), allowed }).map((q) => q.key);

describe("who is shown which queue", () => {
  // the queues a role's permissions could reach. Where the right is not a role permission (decidePerm null: a named decider or approver), the service asks again and counts nothing for
  // anyone not named: tests/integration/approval-inbox.test.ts
  it("needs both the permission to open the page and the permission to decide", () => {
    expect(keys("COMPANY_ADMIN")).toEqual(["ATTENDANCE", "PAY_RATES", "DETAIL_CHANGES", "TRAINING", "DATA_REQUESTS", "PAYROLL_RUNS", "RECON_WAIVERS", "PAID_OUTSIDE_BANK", "OVERTIME", "DEDUCTIONS", "OTHER_EARNINGS", "ARREARS", "HOLIDAY_ADJUSTMENTS", "CLIENT_INPUTS", "SETTLEMENTS", "LOANS", "HOURLY_RATES", "PAY_BASIS", "PAY_METHODS", "INVOICES", "PURCHASE_ORDERS", "BILL_EXCEPTIONS", "REFUNDS", "CLIENT_NOTES", "JOURNALS", "REVERSALS", "TAX_RATES", "BILLING_RULES", "LEAVE", "SICK_SPELLS", "EXITS", "DISCIPLINE", "DOCUMENTS", "REQUISITIONS", "OFFERS", "SELECTIONS", "TRAINING_COSTS", "PROMOTIONS", "AWARDS", "APPRAISALS", "ERASURES", "GUARANTORS", "IMPROVEMENT_PLANS", "PROBATION_REVIEWS", "PROBATION_DECISIONS", "TIME_ENTRIES", "MOVEMENTS", "ROSTER_EXCEPTIONS", "RULE_RELEASES", "MINIMUM_WAGE", "ACTIVATIONS", "SUPPORT_ACCESS"]);
    expect(keys("OPERATIONS")).toEqual(["ATTENDANCE", "TIME_ENTRIES", "MOVEMENTS", "ROSTER_EXCEPTIONS"]);
    expect(keys("HR_ADMIN")).toEqual(["DETAIL_CHANGES", "TRAINING", "DATA_REQUESTS", "LEAVE", "SICK_SPELLS", "EXITS", "DISCIPLINE", "DOCUMENTS", "REQUISITIONS", "OFFERS", "SELECTIONS", "TRAINING_COSTS", "PROMOTIONS", "AWARDS", "APPRAISALS", "ERASURES", "GUARANTORS", "PROBATION_REVIEWS", "PROBATION_DECISIONS", "SUCCESSORS", "TIME_ENTRIES", "RULE_RELEASES", "MINIMUM_WAGE", "ACTIVATIONS"]);
    expect(keys("FINANCE")).toEqual(["DETAIL_CHANGES", "PAYROLL_RUNS", "RECON_WAIVERS", "PAID_OUTSIDE_BANK", "OVERTIME", "DEDUCTIONS", "OTHER_EARNINGS", "ARREARS", "HOLIDAY_ADJUSTMENTS", "CLIENT_INPUTS", "SETTLEMENTS", "LOANS", "TAX_RATES", "PROBATION_DECISIONS", "TIME_ENTRIES", "RULE_RELEASES", "MINIMUM_WAGE", "ACTIVATIONS"]);
    expect(keys("SUPERVISOR")).toEqual(["LEAVE", "TIME_ENTRIES"]);
    expect(keys("EMPLOYEE")).toEqual([]);
  });
  it("a person who may open a page but not decide in it is not shown the queue", () => {
    // PAYROLL_ADMIN opens Pay rate approvals (override.manage) and may decide (payrate.approve), but cannot decide a detail change (employee.approve)
    expect(keys("PAYROLL_ADMIN")).toEqual(["PAY_RATES", "RECON_WAIVERS", "OVERTIME", "DEDUCTIONS", "OTHER_EARNINGS", "ARREARS", "HOLIDAY_ADJUSTMENTS", "CLIENT_INPUTS", "HOURLY_RATES", "PAY_BASIS", "PAY_METHODS", "TIME_ENTRIES", "MINIMUM_WAGE", "ACTIVATIONS"]);
    // the AUDITOR may open Detail change requests (employee.sensitive) but not decide them; only the queues with a named decider remain
    expect(can("AUDITOR", "employee.sensitive")).toBe(true);
    expect(keys("AUDITOR")).toEqual(["PROBATION_DECISIONS", "TIME_ENTRIES", "MINIMUM_WAGE", "ACTIVATIONS"]);
  });
  it("someone who could decide but cannot open the page is not shown a link they could not follow", () => {
    const onlyDecide = (p: string) => ["payrate.approve", "employee.approve", "hr.manage"].includes(p);
    expect(queuesFor({ can: onlyDecide as never, allowed: () => true })).toEqual([]);
  });
  it("a page the company's modules do not include is not shown", () => {
    const without = keys("COMPANY_ADMIN", (h) => !h.startsWith("/hr/"));
    expect(without).toEqual(keys("COMPANY_ADMIN").filter((k) => !QUEUES.find((x) => x.key === k)!.href.startsWith("/hr/")));
    for (const hr of ["TRAINING", "DATA_REQUESTS", "EXITS", "DISCIPLINE"]) expect(without).not.toContain(hr);
    expect(without).toContain("LOANS");
  });
  it("only these pages decide more than one kind of thing; every other queue has a page of its own", () => {
    const hrefs = QUEUES.map((q) => q.href);
    const shared = [...new Set(hrefs.filter((h, i) => hrefs.indexOf(h) !== i))].sort();
    expect(shared).toEqual(["/hr/candidates", "/hr/contracts", "/leave", "/payroll/hourly-pay", "/payroll/runs"]);
  });
});

describe("how it reads", () => {
  const q = (k: string) => QUEUES.find((x) => x.key === k)!;
  it("uses the singular for one", () => {
    expect(waitingText(q("PAY_RATES"), 1)).toBe("1 pay rate proposal waiting for your decision");
    expect(waitingText(q("PAY_RATES"), 3)).toBe("3 pay rate proposals waiting for your decision");
  });
  it("adds the overdue count for data requests", () => {
    expect(waitingText(q("DATA_REQUESTS"), 4, 2)).toBe("4 data access requests open, 2 overdue");
  });
  it("shows only queues with something in them, overdue first, then the largest", () => {
    const items = [toItem(q("TRAINING"), 0), toItem(q("PAY_RATES"), 9), toItem(q("ATTENDANCE"), 2), toItem(q("DATA_REQUESTS"), 1, 1)];
    expect(shown(items).map((i) => i.key)).toEqual(["DATA_REQUESTS", "PAY_RATES", "ATTENDANCE"]);
    expect(shown([toItem(q("TRAINING"), 0)])).toEqual([]);
  });
});
