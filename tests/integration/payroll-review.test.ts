import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { approveRun, returnRun, reviewRun, submitForApproval, withdrawReview } from "@/server/services/payroll";
import { setPayrollReviewRequired } from "@/server/services/payroll-controls";
import { isolatedOrg } from "../helpers";

/**
 * Payroll governance step 1: the review step. A calculated payroll can be checked by someone other than its preparer, who holds the review
 * permission (Payroll Administrator or Finance). When the company requires review, the payroll cannot be submitted for approval until it
 * has been reviewed. Review is undone whenever the figures change or the payroll is sent back, so an old review never covers new numbers.
 * Every person, company and amount here is invented.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);

/** An isolated company with a calculated July payroll prepared by `prep`. */
async function world(opts: { required?: boolean } = {}) {
  const t = await isolatedOrg();
  if (opts.required) await db.organization.update({ where: { id: t.org.id }, data: { payrollReviewRequired: true } });
  const prep = t.ctx("PAYROLL_ADMIN", null, 1);
  const rev = t.ctx("PAYROLL_ADMIN", null, 2);
  const fin = t.ctx("FINANCE", null, 1);
  const fin2 = t.ctx("FINANCE", null, 2);
  const admin = t.ctx("COMPANY_ADMIN", null, 1);
  const period = await db.payrollPeriod.create({
    data: { organizationId: t.org.id, name: "2026-07", year: 2026, month: 7, startDate: day("2026-07-01"), endDate: day("2026-07-31") },
  });
  const run = await db.payrollRun.create({
    data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "CALCULATED", employeeCount: 0, calculatedBy: prep.name, preparedByUserIds: [prep.userId] },
  });
  const row = () => db.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
  return { t, prep, rev, fin, fin2, admin, period, run, row };
}

describe("reviewing a calculated payroll", () => {
  it("moves it to Reviewed and records who reviewed it, when, in the status history and in the audit log", async () => {
    const w = await world();
    await reviewRun(w.rev, w.run.id);
    const r = await w.row();
    expect(r.status).toBe("REVIEWED");
    expect(r).toMatchObject({ reviewedBy: w.rev.name, reviewedByUserId: w.rev.userId, selfReviewed: false });
    expect(r.reviewedAt).toBeInstanceOf(Date);
    const events = await db.runStatusEvent.findMany({ where: { runId: w.run.id }, orderBy: { createdAt: "asc" } });
    expect(events.at(-1)).toMatchObject({ fromStatus: "CALCULATED", toStatus: "REVIEWED", byUserId: w.rev.userId });
    const audit = await db.auditLog.findFirst({ where: { organizationId: w.t.org.id, entity: "PayrollRun", entityId: w.run.id, action: "PAYROLL_REVIEWED" } });
    expect(audit?.userId).toBe(w.rev.userId);
  });

  it("is open to Finance as well as the Payroll Administrator", async () => {
    const w = await world();
    await reviewRun(w.fin, w.run.id);
    expect((await w.row()).status).toBe("REVIEWED");
  });

  it("is refused for a Company Administrator, an HR Administrator and the platform administrator: administrator is not a review right", async () => {
    const w = await world();
    for (const who of [w.admin, w.t.ctx("HR_ADMIN"), w.t.ctx("SUPER_ADMIN")]) {
      await expect(reviewRun(who, w.run.id)).rejects.toThrow();
    }
    const r = await w.row();
    expect(r.status).toBe("CALCULATED");
    expect(r.reviewedByUserId).toBeNull();
  });

  it("is refused for the person who prepared the payroll, and for anyone who recalculated it", async () => {
    const w = await world();
    await expect(reviewRun(w.prep, w.run.id)).rejects.toThrow(/prepared/i);
    await db.payrollRun.update({ where: { id: w.run.id }, data: { preparedByUserIds: [w.prep.userId, w.rev.userId] } });
    await expect(reviewRun(w.rev, w.run.id)).rejects.toThrow(/prepared/i);
    const r = await w.row();
    expect(r.status).toBe("CALCULATED");
    expect(await db.runStatusEvent.count({ where: { runId: w.run.id, toStatus: "REVIEWED" } })).toBe(0);
  });

  it("only applies to a calculated payroll", async () => {
    const w = await world();
    // an approval must record who approved it (a database guard), so the forced states carry an approver other than anyone here
    const approver = { approvedBy: "Some Approver", approvedByUserId: `${w.t.org.code}-APPROVER`, approvedAt: new Date() };
    for (const status of ["DRAFT", "PENDING_APPROVAL", "APPROVED", "LOCKED"] as const) {
      await db.payrollRun.update({ where: { id: w.run.id }, data: { status, ...(status === "APPROVED" || status === "LOCKED" ? approver : {}) } });
      await expect(reviewRun(w.rev, w.run.id), status).rejects.toThrow(/calculated/i);
    }
    await db.payrollRun.update({ where: { id: w.run.id }, data: { approvedBy: null, approvedByUserId: null, approvedAt: null } });
    await db.payrollRun.update({ where: { id: w.run.id }, data: { status: "CALCULATED" } });
    await reviewRun(w.rev, w.run.id);
    await expect(reviewRun(w.fin, w.run.id)).rejects.toThrow(/calculated/i); // already reviewed
  });

  it("waits for the same things that would stop a submission: a variance finding with no written explanation blocks the review", async () => {
    const w = await world();
    const issue = await db.payrollValidationIssue.create({
      data: { organizationId: w.t.org.id, runId: w.run.id, category: "SALARY", severity: "WARNING", code: "TEST_VARIANCE", message: "Test movement", requiresExplanation: true },
    });
    await expect(reviewRun(w.rev, w.run.id)).rejects.toThrow(/can't be reviewed yet/i);
    expect((await w.row()).status).toBe("CALCULATED");
    await db.payrollValidationIssue.update({ where: { id: issue.id }, data: { explanation: "Test: movement accepted.", explainedBy: w.prep.name, explainedByUserId: w.prep.userId, explainedAt: new Date() } });
    await reviewRun(w.rev, w.run.id, { comments: "The explained variance is still an open finding; accepted for this test." }); // a review with findings open needs a note
    expect((await w.row()).status).toBe("REVIEWED");
  });

  it("can be withdrawn with a reason, which puts the payroll back to Calculated and clears who reviewed it", async () => {
    const w = await world({ required: true });
    await reviewRun(w.rev, w.run.id);
    await expect(withdrawReview(w.fin, w.run.id, "  ")).rejects.toThrow(/reason/i);
    await expect(withdrawReview(w.admin, w.run.id, "Not mine to withdraw")).rejects.toThrow(); // administrators hold no review right
    await withdrawReview(w.fin, w.run.id, "Allowance total looks wrong");
    expect(await w.row()).toMatchObject({ status: "CALCULATED", reviewedBy: null, reviewedByUserId: null, reviewedAt: null });
    const last = await db.runStatusEvent.findFirstOrThrow({ where: { runId: w.run.id }, orderBy: { createdAt: "desc" } });
    expect(last).toMatchObject({ fromStatus: "REVIEWED", toStatus: "CALCULATED", reason: "Allowance total looks wrong", byUserId: w.fin.userId });
    await expect(withdrawReview(w.fin, w.run.id, "Again")).rejects.toThrow(/reviewed payroll/i); // nothing left to withdraw
    await expect(submitForApproval(w.prep, w.run.id)).rejects.toThrow(/reviewed/i); // and it needs a fresh review before it can go to approval
  });

  it("cannot reach another company's payroll", async () => {
    const w = await world();
    const other = await isolatedOrg();
    await expect(reviewRun(other.ctx("PAYROLL_ADMIN", null, 9), w.run.id)).rejects.toThrow(/not found/i);
    expect((await w.row()).status).toBe("CALCULATED");
  });
});

describe("a company that requires review", () => {
  it("cannot submit a payroll for approval until it has been reviewed", async () => {
    const w = await world({ required: true });
    await expect(submitForApproval(w.prep, w.run.id)).rejects.toThrow(/reviewed/i);
    expect((await w.row()).status).toBe("CALCULATED");
    await reviewRun(w.rev, w.run.id);
    await submitForApproval(w.prep, w.run.id);
    const r = await w.row();
    expect(r.status).toBe("PENDING_APPROVAL");
    expect(r.reviewedByUserId).toBe(w.rev.userId); // the review stays on the payroll it covered
  });

  it("still needs a different person to approve: review, submit and approve are three separate steps", async () => {
    const w = await world({ required: true });
    await reviewRun(w.rev, w.run.id);
    await submitForApproval(w.prep, w.run.id);
    await expect(approveRun(w.prep, w.run.id)).rejects.toThrow(); // the preparer holds no approval right and is the submitter
    await approveRun(w.fin, w.run.id);
    expect((await w.row()).status).toBe("APPROVED");
  });

  it("must be reviewed again after the payroll is returned for correction", async () => {
    const w = await world({ required: true });
    await reviewRun(w.rev, w.run.id);
    await submitForApproval(w.prep, w.run.id);
    await returnRun(w.fin, w.run.id, "Allowance looks wrong");
    const r = await w.row();
    expect(r).toMatchObject({ status: "CALCULATED", reviewedBy: null, reviewedByUserId: null, reviewedAt: null });
    await expect(submitForApproval(w.prep, w.run.id)).rejects.toThrow(/reviewed/i);
    await reviewRun(w.fin2, w.run.id); // a fresh review by anyone entitled, not the preparer
    await submitForApproval(w.prep, w.run.id);
    expect((await w.row()).status).toBe("PENDING_APPROVAL");
  });
});

describe("a company that does not require review (every existing company)", () => {
  it("submits a calculated payroll exactly as before, and review is optional", async () => {
    const w = await world();
    await submitForApproval(w.prep, w.run.id);
    expect((await w.row()).status).toBe("PENDING_APPROVAL");

    const w2 = await world();
    await reviewRun(w2.rev, w2.run.id);
    await submitForApproval(w2.prep, w2.run.id);
    expect((await w2.row()).status).toBe("PENDING_APPROVAL");
  });
});

describe("the company's 'payroll review required' switch", () => {
  it("can be changed only by the platform administrator, with a reason, and is audited on the company", async () => {
    const w = await world();
    const platform = w.t.ctx("SUPER_ADMIN", null, 7);
    await expect(setPayrollReviewRequired(w.admin, w.t.org.id, true, "Company wants it")).rejects.toThrow(); // a company administrator cannot
    expect((await db.organization.findUniqueOrThrow({ where: { id: w.t.org.id } })).payrollReviewRequired).toBe(false);
    await expect(setPayrollReviewRequired(platform, w.t.org.id, true, "  ")).rejects.toThrow(/reason/i);

    await setPayrollReviewRequired(platform, w.t.org.id, true, "Company asked for a second pair of eyes");
    expect((await db.organization.findUniqueOrThrow({ where: { id: w.t.org.id } })).payrollReviewRequired).toBe(true);
    await expect(setPayrollReviewRequired(w.admin, w.t.org.id, false, "Switch it off")).rejects.toThrow(); // and cannot switch it back off
    expect((await db.organization.findUniqueOrThrow({ where: { id: w.t.org.id } })).payrollReviewRequired).toBe(true);

    await setPayrollReviewRequired(platform, w.t.org.id, false, "Agreed with the company in writing");
    const audits = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, entity: "Organization", entityId: w.t.org.id, action: "PAYROLL_REVIEW_SETTING" }, orderBy: { createdAt: "asc" } });
    expect(audits.map((a) => a.userId)).toEqual([platform.userId, platform.userId]);
    expect(audits.map((a) => a.newValue)).toEqual([{ payrollReviewRequired: true }, { payrollReviewRequired: false }]);
    expect(audits[0].oldValue).toEqual({ payrollReviewRequired: false });
    expect(audits.map((a) => a.reason)).toEqual(["Company asked for a second pair of eyes", "Agreed with the company in writing"]);
  });

  it("refuses a company that does not exist", async () => {
    const w = await world();
    await expect(setPayrollReviewRequired(w.t.ctx("SUPER_ADMIN", null, 7), "no-such-company", true, "Test")).rejects.toThrow(/not found/i);
  });
});
