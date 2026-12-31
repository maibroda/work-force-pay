import { describe, expect, it } from "vitest";
import { can, type Permission, type Role } from "@/lib/auth/permissions";
import { ISSUED_BEFORE_THE_STEP, isBackFilledIssue, isIssued, isReleased, issuedSentence, issueProblem, sendBackProblem } from "@/lib/payroll/issue";
import { RUN_LIFECYCLE } from "@/lib/run-status";

/** The Issue step (docs/plans/payroll-issue-step.md; founder's decision 2026-12-15: approval authorises payroll, Issue releases payslips; separate permissions and audit records). */
const at = new Date("2026-11-26T09:00:00Z");
const run = (status: string, by: string | null = null, when: Date | null = null) => ({ status, payslipsIssuedBy: by, payslipsIssuedAt: when });

describe("who holds payroll.issue", () => {
  const holders = (perm: Permission) => (["COMPANY_ADMIN", "PAYROLL_ADMIN", "FINANCE", "HR_ADMIN", "AUDITOR", "OPERATIONS", "SUPER_ADMIN", "EMPLOYEE", "SUPERVISOR"] as Role[]).filter((r) => can(r, perm));

  it("is the Payroll Administrator, the Company Administrator and the platform administrator, and nobody else", () => {
    expect(holders("payroll.issue").sort()).toEqual(["COMPANY_ADMIN", "PAYROLL_ADMIN", "SUPER_ADMIN"]);
  });

  it("is a different right from approving and from distributing: Finance approves but does not issue", () => {
    expect(can("FINANCE", "payroll.approve")).toBe(true);
    expect(can("FINANCE", "payroll.issue")).toBe(false);
    expect(can("PAYROLL_ADMIN", "payroll.approve")).toBe(false);
    expect(can("PAYROLL_ADMIN", "payroll.issue")).toBe(true);
  });

  it("is held by the platform administrator since the founder's decision of 2026-12-31", () => {
    expect(can("SUPER_ADMIN", "payroll.issue")).toBe(true);
  });
});

describe("what counts as released", () => {
  it("needs the payroll to be approved or later AND issued", () => {
    for (const s of RUN_LIFECYCLE) {
      const approvedOrLater = RUN_LIFECYCLE.indexOf(s) >= RUN_LIFECYCLE.indexOf("APPROVED");
      expect(isReleased(run(s, "Ngozi", at)), `${s} issued`).toBe(approvedOrLater);
      expect(isReleased(run(s)), `${s} not issued`).toBe(false);
    }
    expect(isReleased(run("SUPERSEDED", "Ngozi", at))).toBe(false);
  });

  it("recognises an issue that only the migration wrote", () => {
    expect(isBackFilledIssue(run("APPROVED", ISSUED_BEFORE_THE_STEP, at))).toBe(true);
    expect(isBackFilledIssue(run("APPROVED", "Ngozi", at))).toBe(false);
    expect(isBackFilledIssue(run("APPROVED"))).toBe(false);
    expect(isIssued(run("APPROVED", "Ngozi", at))).toBe(true);
    expect(isIssued(run("APPROVED"))).toBe(false);
  });
});

describe("when a payroll can be issued or sent back", () => {
  it("can be issued from approved onwards, never before, never when superseded", () => {
    for (const s of RUN_LIFECYCLE) expect(issueProblem(run(s)) === null, s).toBe(RUN_LIFECYCLE.indexOf(s) >= RUN_LIFECYCLE.indexOf("APPROVED"));
    expect(issueProblem(run("SUPERSEDED"))).toMatch(/replaced/);
    expect(issueProblem(run("PENDING_APPROVAL"))).toMatch(/once the payroll is approved/);
  });

  it("cannot be sent back once a person has issued it, but can when only the migration back-filled it", () => {
    expect(sendBackProblem(run("APPROVED"))).toBeNull();
    expect(sendBackProblem(run("APPROVED", "Ngozi", at))).toMatch(/supplementary/);
    expect(sendBackProblem(run("APPROVED", ISSUED_BEFORE_THE_STEP, at))).toBeNull();
  });

  it("says who issued it and when, in plain words", () => {
    expect(issuedSentence(run("APPROVED", "Ngozi Eze", at))).toBe("Issued by Ngozi Eze on 2026-11-26.");
    expect(issuedSentence(run("APPROVED", ISSUED_BEFORE_THE_STEP, at))).toMatch(/before the Issue step existed/);
    expect(issuedSentence(run("APPROVED"))).toBe("Not issued.");
  });
});
