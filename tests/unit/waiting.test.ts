import { describe, expect, it } from "vitest";
import { can } from "@/lib/auth/permissions";
import { QUEUES, queuesFor, shown, toItem, waitingText } from "@/lib/waiting";

/** What needs you (pure part): who is shown which queue, and how it reads. */
const keys = (role: Parameters<typeof can>[0], allowed: (h: string) => boolean = () => true) => queuesFor({ can: (p) => can(role, p), allowed }).map((q) => q.key);

describe("who is shown which queue", () => {
  it("needs both the permission to open the page and the permission to decide", () => {
    expect(keys("COMPANY_ADMIN")).toEqual(["ATTENDANCE", "PAY_RATES", "DETAIL_CHANGES", "TRAINING", "DATA_REQUESTS"]);
    expect(keys("OPERATIONS")).toEqual(["ATTENDANCE"]);
    expect(keys("HR_ADMIN")).toEqual(["DETAIL_CHANGES", "TRAINING", "DATA_REQUESTS"]);
    expect(keys("FINANCE")).toEqual(["DETAIL_CHANGES"]);
    expect(keys("SUPERVISOR")).toEqual([]);
  });
  it("a person who may open a page but not decide in it is not shown the queue", () => {
    // PAYROLL_ADMIN opens Pay rate approvals (override.manage) and may decide (payrate.approve), but cannot decide a detail change (employee.approve)
    expect(keys("PAYROLL_ADMIN")).toEqual(["PAY_RATES"]);
    // the AUDITOR may open Detail change requests (employee.sensitive) but not decide them
    expect(can("AUDITOR", "employee.sensitive")).toBe(true);
    expect(keys("AUDITOR")).toEqual([]);
  });
  it("someone who could decide but cannot open the page is not shown a link they could not follow", () => {
    const onlyDecide = (p: string) => ["payrate.approve", "employee.approve", "hr.manage"].includes(p);
    expect(queuesFor({ can: onlyDecide as never, allowed: () => true })).toEqual([]);
  });
  it("a page the company's modules do not include is not shown", () => {
    expect(keys("COMPANY_ADMIN", (h) => !h.startsWith("/hr/"))).toEqual(["ATTENDANCE", "PAY_RATES", "DETAIL_CHANGES"]);
  });
  it("every queue points at a different page", () => {
    expect(new Set(QUEUES.map((q) => q.href)).size).toBe(QUEUES.length);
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
