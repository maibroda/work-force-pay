import { describe, expect, it } from "vitest";
import { approveWaitingMessage } from "@/lib/attendance-approval-message";

/** What the approver is told after "approve everything waiting" (docs/plans/unordered-reads-fixes.md, answer 3). Plain words; a very large approval says how many days it did not reach. */
describe("the message after approving everything waiting", () => {
  it("says how many were approved and how many were left, as before", () => {
    expect(approveWaitingMessage({ approved: 3, skippedOwn: 1, skippedLocked: 1 })).toBe("3 days approved; left waiting: 1 you recorded yourself and 1 in a month whose payroll is closed.");
    expect(approveWaitingMessage({ approved: 1, skippedOwn: 0, skippedLocked: 0 })).toBe("1 day approved.");
    expect(approveWaitingMessage({ approved: 0, skippedOwn: 2, skippedLocked: 0 })).toBe("0 days approved; left waiting: 2 you recorded yourself.");
  });

  it("says how many days it did not reach, and to run it again, when the safety limit stopped it", () => {
    expect(approveWaitingMessage({ approved: 200000, skippedOwn: 0, skippedLocked: 0, notReached: 5 })).toBe("200000 days approved. 5 more days were not reached because this is a very large approval: run it again to carry on.");
    expect(approveWaitingMessage({ approved: 2, skippedOwn: 0, skippedLocked: 0, notReached: 1 })).toContain("1 more day was not reached");
  });
});
