import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { approveRun, returnRun, submitForApproval } from "@/server/services/payroll";
import { designateOwner, revokeOwnership } from "@/server/services/tenant-owner";
import { createUser } from "@/server/services/users";
import { payrollControlStaff } from "@/server/services/payroll-staff";
import { cancelException, completeIndependentReview, exceptionReviewTracking, requestException, soleOperatorEligibility } from "@/server/services/sole-operator";
import { isolatedOrg, uid } from "../helpers";

/**
 * Payroll governance step 3b: the sole-operator exception. In a company with exactly ONE person who can run payroll, the Tenant Owner (who is that person) may ask for approval
 * authority over ONE payroll run, acknowledging it and giving a reason. The system checks the conditions, now and again at the moment of approval; the run is flagged; and an
 * independent review must follow within five working days. Every person and company here is invented.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);

async function person(orgId: string, role: Ctx["role"], label: string, extra: { active?: boolean } = {}) {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@sole.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x", ...extra } });
  const ctx: Ctx = { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
  return ctx;
}

/** A company whose only payroll user is its owner, with a July payroll the owner calculated. Review is required unless said otherwise. */
async function world(opts: { required?: boolean } = {}) {
  const t = await isolatedOrg();
  await db.organization.update({ where: { id: t.org.id }, data: { payrollReviewRequired: opts.required ?? true } });
  const owner = await person(t.org.id, "COMPANY_ADMIN", "owner");
  await designateOwner(owner, owner.userId, true);
  const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-07", year: 2026, month: 7, startDate: day("2026-07-01"), endDate: day("2026-07-31") } });
  const run = await db.payrollRun.create({
    data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "CALCULATED", employeeCount: 0, calculatedBy: owner.name, preparedByUserIds: [owner.userId], calculationCount: 1 },
  });
  const row = () => db.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
  const exc = () => db.approvalException.findFirst({ where: { runId: run.id }, orderBy: { requestedAt: "desc" } });
  const audit = (action: string) => db.auditLog.findMany({ where: { organizationId: t.org.id, action }, orderBy: { createdAt: "asc" } });
  return { t, owner, period, run, row, exc, audit };
}

const WHY = "I am the only person who runs payroll here and the staff must be paid on the 28th.";

describe("who is eligible", () => {
  it("is the Tenant Owner of a company with exactly one payroll-control user, who is that owner", async () => {
    const w = await world();
    expect(await soleOperatorEligibility(w.t.org.id, w.owner.userId)).toEqual({ eligible: true, problems: [] });
  });

  it("is not eligible with no owner designated, or when the owner has lost access", async () => {
    const w = await world();
    await revokeOwnership(w.owner, "Stepping down");
    const none = await soleOperatorEligibility(w.t.org.id, w.owner.userId);
    expect(none.eligible).toBe(false);
    expect(none.problems.join(" ")).toMatch(/no Tenant Owner/i);
    const w2 = await world();
    await db.user.update({ where: { id: w2.owner.userId }, data: { active: false } });
    const lost = await soleOperatorEligibility(w2.t.org.id, w2.owner.userId);
    expect(lost.eligible).toBe(false);
  });

  it("is not eligible once a second person can run payroll, however they were added", async () => {
    const w = await world();
    await person(w.t.org.id, "PAYROLL_ADMIN", "second");
    const r = await soleOperatorEligibility(w.t.org.id, w.owner.userId);
    expect(r.eligible).toBe(false);
    expect(r.problems.join(" ")).toMatch(/more than one/i);
  });

  it("is not eligible for anyone who is not the owner", async () => {
    const w = await world();
    const other = await person(w.t.org.id, "COMPANY_ADMIN", "other", { active: false });
    expect((await soleOperatorEligibility(w.t.org.id, other.userId)).eligible).toBe(false);
  });
});

describe("asking for the exception", () => {
  it("is recorded with who asked, the reason, the acknowledgement and the figures it covers, and is audited", async () => {
    const w = await world();
    await requestException(w.owner, w.run.id, true, WHY);
    const e = await w.exc();
    expect(e).toMatchObject({ status: "ACTIVE", requestedByUserId: w.owner.userId, reason: WHY, controlUserCount: 1, calculationCount: 1, live: true });
    expect(e?.acknowledgement.length).toBeGreaterThan(20);
    expect((await w.audit("APPROVAL_EXCEPTION_GRANTED"))).toHaveLength(1);
    expect((await w.row()).selfApprovedException).toBe(false); // nothing is flagged until the run is actually approved this way
  });

  it("needs the owner's explicit acknowledgement and a reason", async () => {
    const w = await world();
    await expect(requestException(w.owner, w.run.id, false, WHY)).rejects.toThrow(/acknowledge/i);
    await expect(requestException(w.owner, w.run.id, true, "  ")).rejects.toThrow(/reason/i);
    expect(await w.exc()).toBeNull();
  });

  it("is refused to the platform administrator, a payroll user and HR, whatever they say", async () => {
    const w = await world();
    for (const who of [w.t.ctx("SUPER_ADMIN", null, 1), w.t.ctx("PAYROLL_ADMIN", null, 1), w.t.ctx("HR_ADMIN", null, 1), w.t.ctx("FINANCE", null, 1)]) {
      await expect(requestException({ ...who, orgId: w.t.org.id }, w.run.id, true, WHY)).rejects.toThrow();
    }
    expect(await w.exc()).toBeNull();
  });

  it("is refused to a Company Administrator who is not the owner", async () => {
    const w = await world();
    const other = await person(w.t.org.id, "COMPANY_ADMIN", "other", { active: false });
    await expect(requestException(other, w.run.id, true, WHY)).rejects.toThrow(/only the Tenant Owner/i);
  });

  it("is refused when a second person can run payroll, and when the owner needs reassigning", async () => {
    const w = await world();
    await person(w.t.org.id, "FINANCE", "second");
    await expect(requestException(w.owner, w.run.id, true, WHY)).rejects.toThrow(/more than one/i);
    const w2 = await world();
    await db.user.update({ where: { id: w2.owner.userId }, data: { active: false } });
    await expect(requestException(w2.owner, w2.run.id, true, WHY)).rejects.toThrow();
  });

  it("only covers a payroll that is not yet approved, one live request per payroll, and only this company's payroll", async () => {
    const w = await world();
    await requestException(w.owner, w.run.id, true, WHY);
    await expect(requestException(w.owner, w.run.id, true, WHY)).rejects.toThrow(/already/i);
    await db.payrollRun.update({ where: { id: w.run.id }, data: { status: "LOCKED", approvedBy: "Someone", approvedByUserId: "someone-else", approvedAt: new Date() } });
    const w2 = await world();
    await db.payrollRun.update({ where: { id: w2.run.id }, data: { status: "LOCKED", approvedBy: "Someone", approvedByUserId: "someone-else", approvedAt: new Date() } });
    await expect(requestException(w2.owner, w2.run.id, true, WHY)).rejects.toThrow(/not yet approved|before it is approved/i);
    const w3 = await world();
    await expect(requestException(w3.owner, w.run.id, true, WHY)).rejects.toThrow(/not found/i); // another company's payroll
  });

  it("adds no permanent right and is not counted as a payroll user", async () => {
    const w = await world();
    const before = (await payrollControlStaff(w.t.org.id)).map((s) => s.id);
    await requestException(w.owner, w.run.id, true, WHY);
    expect((await payrollControlStaff(w.t.org.id)).map((s) => s.id)).toEqual(before);
    expect(before).toHaveLength(1);
    expect(can("COMPANY_ADMIN", "payroll.review")).toBe(false);
  });
});

describe("approving under the exception", () => {
  it("lets the owner submit and approve the payroll they prepared, flags it, marks the grant used and sets the review date", async () => {
    const w = await world();
    await expect(submitForApproval(w.owner, w.run.id)).rejects.toThrow(/reviewed/i); // review is required and nobody else can do it: without the exception the owner is stuck
    await requestException(w.owner, w.run.id, true, WHY);
    await submitForApproval(w.owner, w.run.id);
    await approveRun(w.owner, w.run.id);
    const r = await w.row();
    expect(r).toMatchObject({ status: "APPROVED", approvedByUserId: w.owner.userId, selfApprovedException: true });
    const e = await w.exc();
    expect(e).toMatchObject({ status: "USED", reviewStatus: "OUTSTANDING", live: true });
    expect(e?.usedAt).toBeInstanceOf(Date);
    expect(e?.reviewDueOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await w.audit("APPROVAL_EXCEPTION_USED"))).toHaveLength(1);
    const events = await db.runStatusEvent.findMany({ where: { runId: w.run.id }, orderBy: { createdAt: "asc" } });
    expect(events.at(-1)).toMatchObject({ toStatus: "APPROVED" });
  });

  it("is for that one payroll only: a second payroll still cannot be approved by the person who prepared it", async () => {
    const w = await world({ required: false });
    await requestException(w.owner, w.run.id, true, WHY);
    const run2 = await db.payrollRun.create({
      data: { organizationId: w.t.org.id, periodId: w.period.id, runNumber: 2, type: "SUPPLEMENTARY", status: "CALCULATED", employeeCount: 0, calculatedBy: w.owner.name, preparedByUserIds: [w.owner.userId], calculationCount: 1 },
    });
    await submitForApproval(w.owner, run2.id);
    await expect(approveRun(w.owner, run2.id)).rejects.toThrow(/prepared or submitted/i);
  });

  it("without the exception, nothing changes: the preparer still cannot approve their own payroll", async () => {
    const w = await world({ required: false });
    await submitForApproval(w.owner, w.run.id);
    await expect(approveRun(w.owner, w.run.id)).rejects.toThrow(/prepared or submitted/i);
    expect((await w.row()).status).toBe("PENDING_APPROVAL");
  });

  it("is checked again at the moment of approval: a second payroll user added behind the system's back ends it", async () => {
    const w = await world();
    await requestException(w.owner, w.run.id, true, WHY);
    await submitForApproval(w.owner, w.run.id);
    await person(w.t.org.id, "FINANCE", "second"); // straight into the database: no hook runs
    await expect(approveRun(w.owner, w.run.id)).rejects.toThrow(/prepared or submitted/i);
    expect((await w.row()).status).toBe("PENDING_APPROVAL");
    expect((await w.exc())?.status).toBe("ACTIVE");
  });

  it("does not cover figures calculated after it was granted", async () => {
    const w = await world();
    await requestException(w.owner, w.run.id, true, WHY);
    await submitForApproval(w.owner, w.run.id);
    await db.payrollRun.update({ where: { id: w.run.id }, data: { calculationCount: { increment: 1 } } }); // recalculated since the owner acknowledged
    await expect(approveRun(w.owner, w.run.id)).rejects.toThrow(/prepared or submitted/i);
  });

  it("cannot be used by anyone but the owner who asked, or after the owner has changed", async () => {
    const w = await world();
    await requestException(w.owner, w.run.id, true, WHY);
    await submitForApproval(w.owner, w.run.id);
    await revokeOwnership(w.owner, "Stepping down");
    await expect(approveRun(w.owner, w.run.id)).rejects.toThrow(/prepared or submitted/i);
    expect((await w.exc())?.status).toBe("REVOKED");
  });
});

describe("ending the exception before it is used", () => {
  it("is revoked, with the reason, as soon as a second payroll user becomes active through the application", async () => {
    const w = await world();
    await requestException(w.owner, w.run.id, true, WHY);
    await createUser(w.owner, { name: "A finance person", email: `fin.${uid()}@sole.test`, role: "FINANCE", password: "Password123!" });
    const e = await w.exc();
    expect(e).toMatchObject({ status: "REVOKED", live: null });
    expect(e?.revokeReason).toMatch(/second/i);
    await submitForApproval(w.owner, w.run.id).catch(() => undefined);
    await expect(approveRun(w.owner, w.run.id)).rejects.toThrow();
  });

  it("keeps an approval that already happened, and its record", async () => {
    const w = await world();
    await requestException(w.owner, w.run.id, true, WHY);
    await submitForApproval(w.owner, w.run.id);
    await approveRun(w.owner, w.run.id);
    await createUser(w.owner, { name: "A finance person", email: `fin.${uid()}@sole.test`, role: "FINANCE", password: "Password123!" });
    expect(await w.exc()).toMatchObject({ status: "USED", reviewStatus: "OUTSTANDING" });
    expect(await w.row()).toMatchObject({ status: "APPROVED", selfApprovedException: true });
  });

  it("can be cancelled by the owner with a reason, and is revoked when the payroll is sent back", async () => {
    const w = await world();
    await requestException(w.owner, w.run.id, true, WHY);
    const e = (await w.exc())!;
    await expect(cancelException(w.owner, e.id, " ")).rejects.toThrow(/reason/i);
    await cancelException(w.owner, e.id, "Found a second person to approve it");
    expect(await w.exc()).toMatchObject({ status: "REVOKED", live: null });
    // a new request is possible for the same payroll
    await requestException(w.owner, w.run.id, true, WHY);
    await submitForApproval(w.owner, w.run.id);
    await returnRun(w.owner, w.run.id, "Two allowances need correcting"); // the owner may also return it
    expect(await w.exc()).toMatchObject({ status: "REVOKED" });
  });

  it("withdraws an approval that is sent back: the flag is cleared and the follow-up review is cancelled", async () => {
    const w = await world();
    await requestException(w.owner, w.run.id, true, WHY);
    await submitForApproval(w.owner, w.run.id);
    await approveRun(w.owner, w.run.id);
    await returnRun(w.owner, w.run.id, "Wrong period");
    expect(await w.row()).toMatchObject({ status: "CALCULATED", selfApprovedException: false });
    expect(await w.exc()).toMatchObject({ status: "USED", reviewStatus: "CANCELLED", live: null });
  });
});

describe("the independent review", () => {
  async function approved() {
    const w = await world();
    await requestException(w.owner, w.run.id, true, WHY);
    await submitForApproval(w.owner, w.run.id);
    await approveRun(w.owner, w.run.id);
    const reviewer = await person(w.t.org.id, "FINANCE", "accountant");
    return { ...w, reviewer, excId: (await w.exc())!.id };
  }

  it("is done by someone else who holds the review permission, with notes, and is recorded and audited", async () => {
    const w = await approved();
    await expect(completeIndependentReview(w.reviewer, w.excId, "CONFIRMED", " ")).rejects.toThrow(/notes/i);
    await completeIndependentReview(w.reviewer, w.excId, "CONFIRMED", "Agreed the net pay to the payslips and the bank file; nothing to query.");
    expect(await w.exc()).toMatchObject({ reviewStatus: "COMPLETED", reviewOutcome: "CONFIRMED", reviewedByUserId: w.reviewer.userId });
    expect((await w.audit("APPROVAL_EXCEPTION_REVIEWED"))).toHaveLength(1);
    await expect(completeIndependentReview(w.reviewer, w.excId, "CONFIRMED", "Again")).rejects.toThrow(/already/i);
  });

  it("records a concern as a concern", async () => {
    const w = await approved();
    await completeIndependentReview(w.reviewer, w.excId, "CONCERNS", "Two employees were paid for days they did not work.");
    expect(await w.exc()).toMatchObject({ reviewOutcome: "CONCERNS" });
  });

  it("is refused for the owner who approved, for anyone without the review permission, and for another company", async () => {
    const w = await approved();
    await expect(completeIndependentReview(w.owner, w.excId, "CONFIRMED", "I checked it myself")).rejects.toThrow();
    const hr = await person(w.t.org.id, "HR_ADMIN", "hr");
    await expect(completeIndependentReview(hr, w.excId, "CONFIRMED", "Looks fine")).rejects.toThrow();
    const other = await isolatedOrg();
    const stranger = await person(other.org.id, "FINANCE", "stranger");
    await expect(completeIndependentReview(stranger, w.excId, "CONFIRMED", "Looks fine")).rejects.toThrow(/not found/i);
    expect((await w.exc())?.reviewStatus).toBe("OUTSTANDING");
  });

  it("is refused for anyone who prepared or submitted the payroll", async () => {
    const w = await approved();
    await db.payrollRun.update({ where: { id: w.run.id }, data: { preparedByUserIds: [w.owner.userId, w.reviewer.userId] } });
    await expect(completeIndependentReview(w.reviewer, w.excId, "CONFIRMED", "Looks fine")).rejects.toThrow(/prepared|independent/i);
  });

  it("cannot be done before the payroll was approved under the exception", async () => {
    const w = await world();
    await requestException(w.owner, w.run.id, true, WHY);
    const reviewer = await person(w.t.org.id, "FINANCE", "accountant");
    await expect(completeIndependentReview(reviewer, (await w.exc())!.id, "CONFIRMED", "Early")).rejects.toThrow(/approved/i);
  });

  it("is tracked: outstanding until the fifth working day, then overdue, then completed, for this company only", async () => {
    const w = await approved();
    const e = (await w.exc())!;
    const due = e.reviewDueOn!;
    const dayBefore = new Date(`${due}T08:00:00Z`);
    const dayAfter = new Date(new Date(`${due}T00:00:00Z`).getTime() + 36 * 3600 * 1000);
    let t = await exceptionReviewTracking(w.t.org.id, dayBefore);
    expect(t.items.map((i) => i.state)).toEqual(["OUTSTANDING"]);
    expect(t).toMatchObject({ outstanding: 1, overdue: 0 });
    t = await exceptionReviewTracking(w.t.org.id, dayAfter);
    expect(t.items.map((i) => i.state)).toEqual(["OVERDUE"]);
    expect(t).toMatchObject({ outstanding: 1, overdue: 1 });
    expect((await exceptionReviewTracking((await isolatedOrg()).org.id, dayAfter)).items).toEqual([]);
    await completeIndependentReview(w.reviewer, w.excId, "CONFIRMED", "Checked, and fine.");
    t = await exceptionReviewTracking(w.t.org.id, dayAfter);
    expect(t.items.map((i) => i.state)).toEqual(["COMPLETED"]);
    expect(t).toMatchObject({ outstanding: 0, overdue: 0 });
  });

  it("an overdue review does not by itself stop the next exception being requested (it is shown, not enforced)", async () => {
    const w = await approved();
    const run2 = await db.payrollRun.create({
      data: { organizationId: w.t.org.id, periodId: w.period.id, runNumber: 2, type: "SUPPLEMENTARY", status: "CALCULATED", employeeCount: 0, calculatedBy: w.owner.name, preparedByUserIds: [w.owner.userId], calculationCount: 1 },
    });
    // only the owner can run payroll here (the accountant above was created straight in the database but holds Finance, so a second user exists): remove them
    await db.user.update({ where: { id: w.reviewer.userId }, data: { active: false } });
    await requestException(w.owner, run2.id, true, WHY);
    expect((await db.approvalException.count({ where: { runId: run2.id, status: "ACTIVE" } }))).toBe(1);
  });
});

describe("the database's own guard on approval", () => {
  async function pending() {
    const w = await world({ required: false });
    await db.payrollRun.update({ where: { id: w.run.id }, data: { status: "PENDING_APPROVAL", submittedBy: w.owner.name, submittedByUserId: w.owner.userId, submittedAt: new Date() } });
    const approve = (data: Record<string, unknown> = {}) =>
      db.payrollRun.update({ where: { id: w.run.id }, data: { status: "APPROVED", approvedBy: w.owner.name, approvedByUserId: w.owner.userId, approvedAt: new Date(), ...data } });
    const grant = (over: Record<string, unknown> = {}) =>
      db.approvalException.create({
        data: { organizationId: w.t.org.id, runId: w.run.id, requestedByUserId: w.owner.userId, requestedBy: w.owner.name, reason: WHY, acknowledgement: "I acknowledge.", controlUserCount: 1, calculationCount: 1, status: "ACTIVE", live: true, ...over },
      });
    return { w, approve, grant };
  }

  it("still refuses a preparer approving their own payroll, with no exception", async () => {
    const { approve } = await pending();
    await expect(approve()).rejects.toThrow(/prepared or submitted/i);
    await expect(approve({ selfApprovedException: true })).rejects.toThrow(/prepared or submitted/i); // the flag alone is not enough
  });

  it("refuses when there is an exception but the run is not flagged, or the exception is someone else's or revoked", async () => {
    const { approve, grant } = await pending();
    await grant();
    await expect(approve()).rejects.toThrow(/prepared or submitted/i); // exception, but no flag
    const p2 = await pending();
    await p2.grant({ requestedByUserId: "someone-else" });
    await expect(p2.approve({ selfApprovedException: true })).rejects.toThrow(/prepared or submitted/i);
    const p3 = await pending();
    await p3.grant({ status: "REVOKED", live: null });
    await expect(p3.approve({ selfApprovedException: true })).rejects.toThrow(/prepared or submitted/i);
  });

  it("allows it only with the flag AND a live exception for that person and that payroll", async () => {
    const { w, approve, grant } = await pending();
    await grant();
    await approve({ selfApprovedException: true });
    expect((await w.row()).status).toBe("APPROVED");
  });
});
