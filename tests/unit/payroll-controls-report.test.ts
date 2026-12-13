import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS, can } from "@/lib/auth/permissions";
import { DEFAULT_REPORT_DAYS, REPORT_DAYS, attentionItems, reportDays, windowStart, type AttentionFacts } from "@/lib/payroll/controls-report";

const calm: AttentionFacts = {
  owner: "OK",
  reviewRequired: true,
  payrollUsers: 4,
  exceptionsOutstanding: 0,
  exceptionsOverdue: 0,
  exceptionReviewsWithConcerns: 0,
  waiverFollowUpsOpen: 0,
  waiverFollowUpsOverdue: 0,
  openCriticalFindings: 0,
  unsettledPosted: 0,
  twoPersonApprovals: 0,
};
const texts = (f: Partial<AttentionFacts>) => attentionItems({ ...calm, ...f });

describe("what deserves the owner's attention", () => {
  it("is nothing when the company is in good order", () => {
    expect(texts({})).toEqual([]);
  });

  it("flags a missing owner, and an owner who has lost access (red, and says exceptions are blocked)", () => {
    expect(texts({ owner: "NONE" })).toEqual([expect.objectContaining({ level: "AMBER", text: expect.stringMatching(/no tenant owner/i) })]);
    const lost = texts({ owner: "NEEDS_REASSIGNING" });
    expect(lost).toEqual([expect.objectContaining({ level: "RED", text: expect.stringMatching(/exceptions are blocked/i) })]);
  });

  it("names the two-person route when it was used: a compensating control, never independent review (founder decision D3)", () => {
    const one = texts({ twoPersonApprovals: 1 });
    expect(one).toEqual([expect.objectContaining({ level: "INFO", text: expect.stringMatching(/1 payroll was approved on the two-person route/i) })]);
    expect(one[0].text).toMatch(/compensating control/i);
    expect(one[0].text).toMatch(/not independent review/i);
    expect(one[0].text).toMatch(/preparer reviewed their own/i);
    const many = texts({ twoPersonApprovals: 3 });
    expect(many).toEqual([expect.objectContaining({ level: "INFO", text: expect.stringMatching(/3 payrolls were approved on the two-person route/i) })]);
    // it is for information only: it never raises the level of anything else and never replaces another item
    const withOther = texts({ twoPersonApprovals: 2, openCriticalFindings: 1 });
    expect(withOther.map((a) => a.level)).toEqual(["RED", "INFO"]);
  });

  it("explains what the number of people who can run payroll means", () => {
    expect(texts({ payrollUsers: 0 })[0]).toMatchObject({ level: "AMBER", text: expect.stringMatching(/nobody.*can run payroll/i) });
    expect(texts({ payrollUsers: 1 })[0]).toMatchObject({ level: "INFO", text: expect.stringMatching(/only one person.*sole-operator exception.*independent review/i) });
    expect(texts({ payrollUsers: 2 })[0]).toMatchObject({ level: "INFO", text: expect.stringMatching(/two people.*review their own/i) });
    expect(texts({ payrollUsers: 3 })).toEqual([]);
  });

  it("flags that review is not required although three or more people can run payroll", () => {
    expect(texts({ reviewRequired: false, payrollUsers: 3 })).toEqual([expect.objectContaining({ level: "AMBER", text: expect.stringMatching(/review is not required/i) })]);
    expect(texts({ reviewRequired: false, payrollUsers: 2 }).some((a) => /review is not required/i.test(a.text))).toBe(false);
  });

  it("counts overdue and outstanding independent reviews of sole-operator approvals, and reviews that recorded concerns", () => {
    const a = texts({ exceptionsOutstanding: 3, exceptionsOverdue: 1 });
    expect(a).toEqual([expect.objectContaining({ level: "RED", text: expect.stringMatching(/1 independent review.*overdue/i) }), expect.objectContaining({ level: "AMBER", text: expect.stringMatching(/2 .*waiting.*not yet due/i) })]);
    expect(texts({ exceptionReviewsWithConcerns: 2 })).toEqual([expect.objectContaining({ level: "RED", text: expect.stringMatching(/2 independent reviews.*concerns/i) })]);
  });

  it("counts waiver follow-ups, critical findings and posted payrolls that are neither reconciled nor waived", () => {
    expect(texts({ waiverFollowUpsOpen: 2, waiverFollowUpsOverdue: 1 })).toEqual([
      expect.objectContaining({ level: "RED", text: expect.stringMatching(/1 waiver follow-up.*overdue/i) }),
      expect.objectContaining({ level: "AMBER", text: expect.stringMatching(/1 .*still open, not yet due/i) }),
    ]);
    expect(texts({ openCriticalFindings: 1 })).toEqual([expect.objectContaining({ level: "RED", text: expect.stringMatching(/1 critical finding is open/i) })]);
    expect(texts({ openCriticalFindings: 2 })[0].text).toMatch(/2 critical findings are open/i);
    expect(texts({ unsettledPosted: 2 })).toEqual([expect.objectContaining({ level: "AMBER", text: expect.stringMatching(/2 posted payrolls are neither reconciled nor waived/i) })]);
  });

  it("puts red before amber before information, whatever the order of discovery", () => {
    const levels = texts({ payrollUsers: 1, owner: "NONE", openCriticalFindings: 1, unsettledPosted: 1 }).map((a) => a.level);
    expect(levels).toEqual(["RED", "AMBER", "AMBER", "INFO"]);
  });
});

describe("the period the report looks back over", () => {
  it("accepts 30, 90 or 365 days and falls back to 90 for anything else", () => {
    expect(REPORT_DAYS).toEqual([30, 90, 365]);
    for (const d of ["30", "90", "365"]) expect(reportDays(d)).toBe(Number(d));
    for (const bad of [undefined, "", "7", "abc", "-30", "90.5", "9999"]) expect(reportDays(bad)).toBe(DEFAULT_REPORT_DAYS);
  });
  it("starts exactly that many days before now", () => {
    expect(windowStart(30, new Date("2026-12-31T10:00:00Z")).toISOString()).toBe("2026-12-01T10:00:00.000Z");
    expect(windowStart(365, new Date("2026-12-31T10:00:00Z")).toISOString()).toBe("2025-12-31T10:00:00.000Z");
  });
});

describe("who may see the report", () => {
  it("is the company administrator (who is always the owner's role) and the auditor, and nobody who runs, reviews, approves or pays a payroll, nor the platform administrator", () => {
    const holders = (Object.keys(ROLE_PERMISSIONS) as Array<keyof typeof ROLE_PERMISSIONS>).filter((r) => can(r, "payroll.controls.report")).sort();
    expect(holders).toEqual(["AUDITOR", "COMPANY_ADMIN"]);
  });
});
