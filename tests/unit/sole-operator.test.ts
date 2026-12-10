import { describe, expect, it } from "vitest";
import { can, ROLE_PERMISSIONS, type Role } from "@/lib/auth/permissions";
import { REVIEW_WORKING_DAYS, reviewDueDate, reviewState, soleOperatorProblems } from "@/lib/payroll/sole-operator";

/**
 * Payroll governance step 3b: the sole-operator exception. A company with exactly one person who can run payroll cannot get a second person to approve it, so its Tenant Owner may ask
 * for approval authority over ONE payroll run; an independent review must follow within five working days. These are the pure rules; the database behaviour is in
 * tests/integration/sole-operator.test.ts. Nothing here is a real person or company.
 */
const ok = { ownerStatus: "OK" as const, controlUserCount: 1, requesterIsOwner: true, soleUserIsOwner: true };

describe("who may ask for the exception", () => {
  it("needs a Tenant Owner in place, exactly one payroll-control user, who is that owner and the one asking", () => {
    expect(soleOperatorProblems(ok)).toEqual([]);
  });

  it("says why, in plain words, for each condition that fails", () => {
    expect(soleOperatorProblems({ ...ok, ownerStatus: "NONE" }).join(" ")).toMatch(/no Tenant Owner/i);
    expect(soleOperatorProblems({ ...ok, ownerStatus: "NEEDS_REASSIGNING" }).join(" ")).toMatch(/reassign/i);
    expect(soleOperatorProblems({ ...ok, controlUserCount: 2 }).join(" ")).toMatch(/more than one/i);
    expect(soleOperatorProblems({ ...ok, controlUserCount: 0 }).join(" ")).toMatch(/nobody/i);
    expect(soleOperatorProblems({ ...ok, requesterIsOwner: false }).join(" ")).toMatch(/only the Tenant Owner/i);
    expect(soleOperatorProblems({ ...ok, soleUserIsOwner: false }).join(" ")).toMatch(/owner is not/i);
  });

  it("reports every problem at once", () => {
    expect(soleOperatorProblems({ ownerStatus: "NONE", controlUserCount: 3, requesterIsOwner: false, soleUserIsOwner: false }).length).toBeGreaterThanOrEqual(3);
  });
});

describe("the independent review is due within five working days", () => {
  it("counts working days after the approval, skipping weekends", () => {
    expect(REVIEW_WORKING_DAYS).toBe(5);
    expect(reviewDueDate("2026-07-06")).toBe("2026-07-13"); // Monday approval: due the next Monday
    expect(reviewDueDate("2026-07-10")).toBe("2026-07-17"); // Friday approval: due the next Friday
    expect(reviewDueDate("2026-07-11")).toBe("2026-07-17"); // Saturday approval: the week after starts Monday
  });

  it("is Outstanding until the due date has passed, then Overdue; Completed once done", () => {
    expect(reviewState("2026-07-13", false, "2026-07-06")).toBe("OUTSTANDING");
    expect(reviewState("2026-07-13", false, "2026-07-13")).toBe("OUTSTANDING"); // still the last day
    expect(reviewState("2026-07-13", false, "2026-07-14")).toBe("OVERDUE");
    expect(reviewState("2026-07-13", true, "2026-08-01")).toBe("COMPLETED");
  });
});

describe("the permission to request the exception", () => {
  it("is held by the Company Administrator only: not the platform administrator, not a payroll user", () => {
    const holders = (Object.keys(ROLE_PERMISSIONS) as Role[]).filter((r) => can(r, "payroll.exception.request")).sort();
    expect(holders).toEqual(["COMPANY_ADMIN"]);
  });
});
