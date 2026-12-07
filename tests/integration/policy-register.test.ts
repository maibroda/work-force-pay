import { describe, expect, it } from "vitest";
import type { Ctx } from "@/lib/auth/context";
import { db } from "@/lib/db";
import type { ReviewInput } from "@/lib/policy-register";
import { ensurePolicyRegister, getPolicy, grantPolicyCapability, listPolicyGrants, listPolicyRegister, policyOwnerOrgId, recordFounderDecision, recordPolicyReview as recordRaw, revokePolicyCapability } from "@/server/services/policy-register";
import { isolatedOrg, uid } from "../helpers";

/**
 * Legal governance, PIECE G1 (docs/plans/legal-governance-plan.md; the founder's choices of 2026-12-02): the register of the seven policies P1 to P7, every one OUTSTANDING; the review record an authorised person enters from the adviser's advice, with evidence;
 * the founder's decision on a conflict; and the named-people grants that say who may record a review. This piece records and displays: it does NOT yet stop any setting being switched on (piece G2), and nothing here makes a policy legally approved by itself.
 * Every company is its own invented one; reviewer names, firms and advice are invented.
 */
/** The values an approving review approves (piece G3: the recorder confirms them from the advice); a conflict approves nothing, and P5 and P7 have no setting. The figures are the defaults. */
const VALUES: Record<string, Record<string, unknown>> = {
  P1: { sickDaysPerYear: 5 },
  P2: { hourlyLeavePct: 2.5, hourlyLeaveBasis: "BASIC" },
  P3: { hourlyAverageBasis: "GROSS_EARNINGS", hourlyAverageMonths: 3, hourlyAverageWeekday: true, hourlyAverageWeekend: true, hourlyAverageHoliday: true },
  P4: { eligibilityMonths: 12 },
  P6: { maxDeductionPctOfGross: 33.33 },
};
const recordPolicyReview = (ctx: Ctx, ref: string, input: ReviewInput) => recordRaw(ctx, ref, { approvedValues: input.outcome === "CONFLICT" ? undefined : VALUES[ref], ...input });

const review = (over: Partial<ReviewInput> = {}): ReviewInput => ({
  outcome: "APPROVED_AS_BUILT",
  reviewerName: "A. Adviser",
  reviewerFirm: "Example Advisers LLP",
  reviewerCapacity: "Employment law adviser",
  submittedOn: "2026-11-30",
  reviewedOn: "2026-12-01",
  approvedWording: "SECRET-WORDING the approved wording.",
  requiredAmendments: "",
  evidence: [{ title: "Advice letter", reference: "Letter of 1 December 2026, ref EX-1" }],
  ...over,
});

async function world() {
  const t = await isolatedOrg();
  const founder = t.ctx("SUPER_ADMIN", null, 1);
  const admin = t.ctx("COMPANY_ADMIN", null, 2);
  const payroll = t.ctx("PAYROLL_ADMIN", null, 3);
  const finance = t.ctx("FINANCE", null, 4);
  const hr = t.ctx("HR_ADMIN", null, 5);
  const auditor = t.ctx("AUDITOR", null, 6);
  const employee = t.ctx("EMPLOYEE", null, 7);
  /** A real user of the company (a grant points at one), and the context they act in. */
  const person = async (role: Ctx["role"], name: string) => {
    const u = await db.user.create({ data: { organizationId: t.org.id, email: `${uid()}@policy.test`, name, passwordHash: "x", role } });
    return { user: u, ctx: { userId: u.id, orgId: t.org.id, role, name, email: u.email, employeeId: null } as Ctx };
  };
  const audit = (action: string) => db.auditLog.findMany({ where: { organizationId: t.org.id, action } });
  return { t, founder, admin, payroll, finance, hr, auditor, employee, person, audit };
}

describe("the register of the seven policies", () => {
  it("has P1 to P7, every one OUTSTANDING with no reviewer, no dates and no wording, and making it twice changes nothing", async () => {
    const w = await world();
    await ensurePolicyRegister(w.t.org.id);
    await ensurePolicyRegister(w.t.org.id);
    expect(await db.payrollPolicy.count({ where: { organizationId: w.t.org.id } })).toBe(7);
    const reg = await listPolicyRegister(w.auditor);
    expect(reg.policies.map((p) => p.ref)).toEqual(["P1", "P2", "P3", "P4", "P5", "P6", "P7"]);
    for (const p of reg.policies) {
      expect(p.status).toBe("OUTSTANDING");
      expect(p.latestReview).toMatchObject({ outcome: "OUTSTANDING", reviewerName: null, reviewerFirm: null, reviewerCapacity: null, submittedOn: null, reviewedOn: null, approvedWording: null, requiredAmendments: null });
      expect(p.reviewCount).toBe(1);
    }
    expect(await db.policyReview.count({ where: { organizationId: w.t.org.id } })).toBe(7);
  });

  it("shows what each policy is configured as today without ever treating a configuration as an approval: changing a setting leaves every review OUTSTANDING", async () => {
    const w = await world();
    const before = await listPolicyRegister(w.auditor);
    const p1 = before.policies.find((p) => p.ref === "P1")!;
    expect(p1.configuration.length).toBeGreaterThan(0);
    await db.leavePolicy.upsert({ where: { organizationId: w.t.org.id }, create: { organizationId: w.t.org.id, sickDaysPerYear: 9 }, update: { sickDaysPerYear: 9 } });
    const after = await listPolicyRegister(w.auditor);
    const text = (ref: string) => after.policies.find((p) => p.ref === ref)!.configuration.map((c) => `${c.label}: ${c.value}`).join(" | ");
    expect(text("P1")).toContain("9");
    expect(text("P6")).toMatch(/recovery/i);
    for (const p of after.policies) expect(p.status).toBe("OUTSTANDING");
    expect(JSON.stringify(after.policies.map((p) => p.summary))).not.toMatch(/legally approved/i);
  });

  it("shows 12 paid sick days for a company that has not saved a leave policy yet, with the note that the default applies", async () => {
    const w = await world();
    await db.leavePolicy.deleteMany({ where: { organizationId: w.t.org.id } });
    const p1 = (await listPolicyRegister(w.auditor)).policies.find((p) => p.ref === "P1")!;
    const line = p1.configuration.find((c) => c.label === "Paid sick days a year")!;
    expect(line.value).toContain("12");
    expect(line.value).toMatch(/default applies/);
  });

  it("belongs to one company: another company has its own, and a bureau's client uses the bureau's", async () => {
    const a = await world();
    const b = await world();
    await ensurePolicyRegister(a.t.org.id);
    const ids = (await listPolicyRegister(a.auditor)).policies.map((p) => p.id);
    expect((await listPolicyRegister(b.auditor)).policies.map((p) => p.id).some((id) => ids.includes(id))).toBe(false);
    // b becomes a client of a (a must be a bureau, which the database insists on): its register is a's
    await db.organization.update({ where: { id: a.t.org.id }, data: { isBureau: true } });
    await db.organization.update({ where: { id: b.t.org.id }, data: { bureauOrganizationId: a.t.org.id } });
    expect(await policyOwnerOrgId(b.t.org.id)).toBe(a.t.org.id);
    expect(await policyOwnerOrgId(a.t.org.id)).toBe(a.t.org.id);
    expect((await listPolicyRegister(b.auditor)).policies.map((p) => p.id)).toEqual(ids);
  });

  it("is for people who may see it: the auditor, payroll, finance, HR and the administrators can; an employee cannot", async () => {
    const w = await world();
    for (const c of [w.auditor, w.payroll, w.finance, w.hr, w.admin, w.founder]) expect((await listPolicyRegister(c)).policies).toHaveLength(7);
    await expect(listPolicyRegister(w.employee)).rejects.toThrow(/permission/);
  });
});

describe("who may record a review: named people the founder grants, and nobody else", () => {
  it("no role can record a review without a grant, not even the company administrator or the founder", async () => {
    const w = await world();
    for (const c of [w.admin, w.payroll, w.finance, w.hr, w.auditor, w.founder]) await expect(recordPolicyReview(c, "P1", review())).rejects.toThrow(/grant|permission/i);
    expect(await db.policyReview.count({ where: { organizationId: w.t.org.id, outcome: { not: "OUTSTANDING" } } })).toBe(0);
  });

  it("only the founder grants it, to an active user of the company, with a reason; the grant can be revoked, and an ended or revoked grant no longer lets anyone record", async () => {
    const w = await world();
    const adviserUser = await w.person("AUDITOR", "Entered Advice");
    for (const c of [w.admin, w.payroll, w.hr]) await expect(grantPolicyCapability(c, adviserUser.user.id, { capability: "RECORD_REVIEW", reason: "To record advice" })).rejects.toThrow(/permission/);
    await expect(grantPolicyCapability(w.founder, adviserUser.user.id, { capability: "RECORD_REVIEW", reason: "" })).rejects.toThrow(/reason/i);
    await expect(grantPolicyCapability(w.founder, "no-such-user", { capability: "RECORD_REVIEW", reason: "To record advice" })).rejects.toThrow(/user/i);
    const other = await world();
    const stranger = await other.person("AUDITOR", "Other Company");
    await expect(grantPolicyCapability(w.founder, stranger.user.id, { capability: "RECORD_REVIEW", reason: "To record advice" })).rejects.toThrow(/user/i);
    const grant = await grantPolicyCapability(w.founder, adviserUser.user.id, { capability: "RECORD_REVIEW", reason: "To record the adviser's written advice" });
    expect((await listPolicyGrants(w.founder)).map((g) => g.id)).toContain(grant.id);
    await expect(listPolicyGrants(w.payroll)).rejects.toThrow(/permission/);
    const done = await recordPolicyReview(adviserUser.ctx, "P1", review());
    expect(done.outcome).toBe("APPROVED_AS_BUILT");
    await revokePolicyCapability(w.founder, grant.id, "No longer needed");
    await expect(recordPolicyReview(adviserUser.ctx, "P2", review())).rejects.toThrow(/grant|permission/i);
    // an ended grant does not count
    const ended = await grantPolicyCapability(w.founder, adviserUser.user.id, { capability: "RECORD_REVIEW", reason: "A short grant" });
    await db.userPolicyGrant.update({ where: { id: ended.id }, data: { endsOn: new Date("2020-01-01T00:00:00Z") } });
    await expect(recordPolicyReview(adviserUser.ctx, "P2", review())).rejects.toThrow(/grant|permission/i);
    expect((await w.audit("POLICY_GRANT_ADDED")).length).toBe(2);
    expect((await w.audit("POLICY_GRANT_REVOKED")).length).toBe(1);
  });
});

describe("recording a review", () => {
  async function recorder() {
    const w = await world();
    const p = await w.person("AUDITOR", "Entered Advice");
    await grantPolicyCapability(w.founder, p.user.id, { capability: "RECORD_REVIEW", reason: "To record the adviser's written advice" });
    return { ...w, rec: p.ctx };
  }

  it("is a NEW record that keeps the history: the policy's status is its latest review, the earlier OUTSTANDING record stays, and the evidence is linked", async () => {
    const w = await recorder();
    const r = await recordPolicyReview(w.rec, "P2", review({ outcome: "APPROVED_WITH_AMENDMENTS", requiredAmendments: "Calculate on all qualifying earnings instead." }));
    expect(r.outcome).toBe("APPROVED_WITH_AMENDMENTS");
    const detail = await getPolicy(w.auditor, "P2");
    expect(detail.status).toBe("APPROVED_WITH_AMENDMENTS");
    expect(detail.reviews.map((x) => x.outcome)).toEqual(["APPROVED_WITH_AMENDMENTS", "OUTSTANDING"]);
    expect(detail.reviews[0]).toMatchObject({ reviewerName: "A. Adviser", reviewerFirm: "Example Advisers LLP", reviewerCapacity: "Employment law adviser", enteredBy: w.rec.name, enteredByUserId: w.rec.userId });
    expect(detail.reviews[0].evidence).toHaveLength(1);
    expect(detail.reviews[0].submittedOn?.toISOString().slice(0, 10)).toBe("2026-11-30");
    // the others are untouched
    expect((await listPolicyRegister(w.auditor)).policies.filter((p) => p.status !== "OUTSTANDING").map((p) => p.ref)).toEqual(["P2"]);
    // a later review replaces it as the status, and the record before is still there
    await recordPolicyReview(w.rec, "P2", review({ outcome: "APPROVED_AS_BUILT" }));
    expect((await getPolicy(w.auditor, "P2")).reviews.map((x) => x.outcome)).toEqual(["APPROVED_AS_BUILT", "APPROVED_WITH_AMENDMENTS", "OUTSTANDING"]);
  });

  it("refuses an incomplete review with plain reasons, an unknown policy, and the outcome OUTSTANDING; nothing is stored", async () => {
    const w = await recorder();
    await expect(recordPolicyReview(w.rec, "P1", review({ reviewerName: "", evidence: [] }))).rejects.toThrow(/reviewer's name|evidence/i);
    await expect(recordPolicyReview(w.rec, "P1", review({ approvedWording: "" }))).rejects.toThrow(/approved wording/i);
    await expect(recordPolicyReview(w.rec, "P1", review({ outcome: "OUTSTANDING" }))).rejects.toThrow(/outstanding/i);
    await expect(recordPolicyReview(w.rec, "P9", review())).rejects.toThrow(/policy/i);
    expect(await db.policyReview.count({ where: { organizationId: w.t.org.id, outcome: { not: "OUTSTANDING" } } })).toBe(0);
  });

  it("is audited with ids, the outcome and the dates only: never the wording, the amendments, the evidence or the reviewer's firm", async () => {
    const w = await recorder();
    await recordPolicyReview(w.rec, "P3", review({ outcome: "CONFLICT", approvedWording: "", requiredAmendments: "SECRET-AMENDMENT raise the figure." }));
    const rows = await w.audit("POLICY_REVIEW_RECORDED");
    expect(rows).toHaveLength(1);
    expect(rows[0].newValue).toMatchObject({ policy: "P3", outcome: "CONFLICT", reviewedOn: "2026-12-01", evidenceCount: 1 });
    expect(JSON.stringify(rows)).not.toMatch(/SECRET|Example Advisers|Advice letter|Letter of/);
    expect(rows[0].userId).toBe(w.rec.userId);
  });
});

describe("a conflict goes to the founder", () => {
  it("only the founder decides, only on the policy's latest review when it is a CONFLICT, once, with the supporting documentation; the policy stays in conflict and the advice is untouched", async () => {
    const w = await world();
    const p = await w.person("AUDITOR", "Entered Advice");
    await grantPolicyCapability(w.founder, p.user.id, { capability: "RECORD_REVIEW", reason: "To record the adviser's written advice" });
    const ok = await recordPolicyReview(p.ctx, "P1", review({ outcome: "APPROVED_AS_BUILT" }));
    await expect(recordFounderDecision(w.founder, ok.id, { kind: "AMEND_POLICY", decision: "Raise it to ten days.", supportingReference: "Founder minute 1" })).rejects.toThrow(/conflict/i);
    const conflict = await recordPolicyReview(p.ctx, "P4", review({ outcome: "CONFLICT", approvedWording: "", requiredAmendments: "The twelve-month wait is not lawful for sick days: remove it." }));
    for (const c of [w.admin, w.payroll, w.finance, w.hr, w.auditor, p.ctx]) await expect(recordFounderDecision(c, conflict.id, { kind: "AMEND_POLICY", decision: "Remove the wait for sick days.", supportingReference: "Founder minute 2" })).rejects.toThrow(/permission/);
    await expect(recordFounderDecision(w.founder, conflict.id, { kind: "AMEND_POLICY", decision: "short", supportingReference: "Founder minute 2" })).rejects.toThrow(/decision/i);
    await expect(recordFounderDecision(w.founder, conflict.id, { kind: "AMEND_POLICY", decision: "Remove the wait for sick days.", supportingReference: "" })).rejects.toThrow(/supporting/i);
    const d = await recordFounderDecision(w.founder, conflict.id, { kind: "AMEND_POLICY", decision: "Remove the wait for sick days.", supportingReference: "Founder minute 2" });
    expect([d.kind, d.decidedByUserId]).toEqual(["AMEND_POLICY", w.founder.userId]);
    await expect(recordFounderDecision(w.founder, conflict.id, { kind: "ACCEPT_DOCUMENTED_DIFFERENCE", decision: "Accept the difference.", supportingReference: "Founder minute 3" })).rejects.toThrow(/already/i);
    const detail = await getPolicy(w.auditor, "P4");
    expect(detail.status).toBe("CONFLICT"); // a decision is not an approval
    expect(detail.reviews[0].founderDecision?.kind).toBe("AMEND_POLICY");
    expect(detail.reviews[0].requiredAmendments).toContain("twelve-month wait");
    const rows = await w.audit("FOUNDER_DECISION_RECORDED");
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toMatch(/Remove the wait|Founder minute/);
    // a newer review makes the earlier conflict history, and it can no longer be decided on
    await recordPolicyReview(p.ctx, "P4", review({ outcome: "APPROVED_WITH_AMENDMENTS", requiredAmendments: "Wait removed for sick days." }));
    const older = await db.policyReview.create({ data: { organizationId: w.t.org.id, policyId: detail.id, outcome: "CONFLICT", reviewerName: "x", reviewerFirm: "x", reviewerCapacity: "x", submittedOn: new Date("2026-11-01T00:00:00Z"), reviewedOn: new Date("2026-11-02T00:00:00Z"), requiredAmendments: "x", enteredBy: "x", enteredByUserId: "x", createdAt: new Date("2026-01-01T00:00:00Z") } });
    await expect(recordFounderDecision(w.founder, older.id, { kind: "AMEND_POLICY", decision: "Another decision here.", supportingReference: "Founder minute 4" })).rejects.toThrow(/latest|conflict/i);
  });
});
