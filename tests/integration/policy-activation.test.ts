import { describe, expect, it } from "vitest";
import type { Ctx } from "@/lib/auth/context";
import { db } from "@/lib/db";
import type { PolicyRef } from "@/lib/policy-register";
import { setHolidayRecoveryEnabled } from "@/server/services/holiday-recovery";
import { hourlyPayEnabled, setHourlyPayEnabled } from "@/server/services/hourly-pay";
import { activationOverview, decideActivation, requestActivation, setProductionFlag } from "@/server/services/policy-activation";
import { enforcePolicyGate, payrollPolicyFindings, policyUseOfRun } from "@/server/services/policy-gate";
import { ensurePolicyRegister, grantPolicyCapability, recordFounderDecision, recordPolicyReview, revokePolicyCapability } from "@/server/services/policy-register";
import { configuredValuesFor } from "@/server/services/policy-values";
import { isolatedOrg, uid } from "../helpers";

/**
 * Legal governance, PIECE G2 (docs/plans/legal-governance-plan.md; the founder's choices of 2026-12-03): in a PRODUCTION company, hourly pay and the recovery of overpaid holiday pay can be switched on only through an activation request that a SECOND person, granted
 * the right, approves while the legal reviews are recorded as approved as built (P1 to P5 for hourly pay, P6 for the recovery). Every attempt, refused ones too, is kept. A company that is not production works exactly as before.
 * Every company, person, adviser and piece of advice here is invented.
 */
const ALL: PolicyRef[] = ["P1", "P2", "P3", "P4", "P5", "P6", "P7"];

async function world() {
  const t = await isolatedOrg();
  const founder = t.ctx("SUPER_ADMIN", null, 1);
  const admin = t.ctx("COMPANY_ADMIN", null, 2);
  const payroll = t.ctx("PAYROLL_ADMIN", null, 3);
  const finance = t.ctx("FINANCE", null, 4);
  const hr = t.ctx("HR_ADMIN", null, 5);
  const auditor = t.ctx("AUDITOR", null, 6);
  /** A second person with the settings right, who can ask for a switch too. */
  const admin2 = t.ctx("COMPANY_ADMIN", null, 8);
  /** A real user of the company (a grant points at one), and the context they act in. */
  const person = async (role: Ctx["role"], name: string) => {
    const u = await db.user.create({ data: { organizationId: t.org.id, email: `${uid()}@activation.test`, name, passwordHash: "x", role } });
    return { user: u, ctx: { userId: u.id, orgId: t.org.id, role, name, email: u.email, employeeId: null } as Ctx };
  };
  const reviewer = await person("AUDITOR", "Entered Advice");
  await grantPolicyCapability(founder, reviewer.user.id, { capability: "RECORD_REVIEW", reason: "To record the adviser's advice" });
  // the company's payroll rule and leave policy, every setting at its default (the values a review approves are compared with these, piece G3)
  await db.payrollRule.create({ data: { organizationId: t.org.id, version: "2026.1", effectiveFrom: new Date("2026-01-01T00:00:00Z") } });
  await db.leavePolicy.create({ data: { organizationId: t.org.id } });
  /** Records a review for each policy, from invented advice; an approving review approves the values the company has configured (the recorder confirms the pre-filled form). */
  const record = async (refs: PolicyRef[], outcome: "APPROVED_AS_BUILT" | "APPROVED_WITH_AMENDMENTS" | "CONFLICT" = "APPROVED_AS_BUILT") => {
    for (const ref of refs) {
      const configured = outcome === "CONFLICT" ? {} : await configuredValuesFor(ref, t.org.id);
      await recordPolicyReview(reviewer.ctx, ref, {
        approvedValues: Object.keys(configured).length ? configured : undefined,
        outcome,
        reviewerName: "A. Adviser",
        reviewerFirm: "Example Advisers LLP",
        reviewerCapacity: "Employment law adviser",
        submittedOn: "2026-11-30",
        reviewedOn: "2026-12-01",
        approvedWording: outcome === "CONFLICT" ? "" : "The approved wording.",
        requiredAmendments: outcome === "APPROVED_AS_BUILT" ? "" : "Amend as advised.",
        evidence: [{ title: "Advice letter", reference: "Letter of 1 December 2026, ref EX-1" }],
      });
    }
  };
  /** A named approver: someone the founder has granted the right to approve an activation. */
  const approver = async (name = "Approver") => {
    const p = await person("PAYROLL_ADMIN", name);
    await grantPolicyCapability(founder, p.user.id, { capability: "APPROVE_ACTIVATION", reason: "To approve activations" });
    return p;
  };
  const audit = (action: string) => db.auditLog.findMany({ where: { organizationId: t.org.id, action } });
  const makeProduction = () => setProductionFlag(founder, true, "Live from January");
  return { t, founder, admin, admin2, payroll, finance, hr, auditor, person, reviewer, record, approver, audit, makeProduction };
}

describe("the production flag", () => {
  it("is set only by a super administrator, with a reason, and is audited with the reason (as the other company switches are)", async () => {
    const w = await world();
    for (const c of [w.admin, w.payroll, w.finance, w.hr, w.auditor]) await expect(setProductionFlag(c, true, "Live from January")).rejects.toThrow(/permission/);
    await expect(setProductionFlag(w.founder, true, "")).rejects.toThrow(/reason/i);
    expect((await db.organization.findUniqueOrThrow({ where: { id: w.t.org.id } })).isProduction).toBe(false);
    await setProductionFlag(w.founder, true, "Live from January");
    const org = await db.organization.findUniqueOrThrow({ where: { id: w.t.org.id } });
    expect(org).toMatchObject({ isProduction: true, productionSetBy: w.founder.name });
    expect(org.productionSetAt).toBeInstanceOf(Date);
    const rows = await w.audit("PRODUCTION_FLAG_CHANGED");
    expect(rows).toHaveLength(1);
    expect(rows[0].reason).toBe("Live from January");
    await expect(setProductionFlag(w.founder, true, "Again")).rejects.toThrow(/already/i);
  });

  it("can be taken off again by a super administrator, with a reason, and the change is audited", async () => {
    const w = await world();
    await w.makeProduction();
    await setProductionFlag(w.founder, false, "Marked by mistake");
    expect((await db.organization.findUniqueOrThrow({ where: { id: w.t.org.id } })).isProduction).toBe(false);
    expect(await w.audit("PRODUCTION_FLAG_CHANGED")).toHaveLength(2);
  });

  it("counts a bureau's client with an ACTIVE engagement as production without the flag, and not one that is still onboarding", async () => {
    const bureau = await world();
    const client = await world();
    await db.organization.update({ where: { id: bureau.t.org.id }, data: { isBureau: true } });
    await db.organization.update({ where: { id: client.t.org.id }, data: { bureauOrganizationId: bureau.t.org.id } });
    await db.clientEngagement.create({ data: { bureauOrganizationId: bureau.t.org.id, clientOrganizationId: client.t.org.id, package: "PAYROLL_COMPLIANCE", startDate: new Date("2026-10-01T00:00:00Z"), termMonths: 12, status: "ONBOARDING", createdBy: "Test" } });
    expect((await activationOverview(client.auditor)).production.isProduction).toBe(false);
    await db.clientEngagement.update({ where: { clientOrganizationId: client.t.org.id }, data: { status: "ACTIVE" } });
    const o = await activationOverview(client.auditor);
    expect(o.production).toMatchObject({ isProduction: true, flagged: false, bureauClientActive: true });
  });
});

describe("a company that is not production works exactly as before", () => {
  it("switches hourly pay and the recovery on and off directly", async () => {
    const w = await world();
    await setHourlyPayEnabled(w.admin, true);
    expect(await hourlyPayEnabled(w.t.org.id)).toBe(true);
    await setHolidayRecoveryEnabled(w.admin, true, "Testing the recovery");
    expect((await db.hourlyPaySetting.findUniqueOrThrow({ where: { organizationId: w.t.org.id } })).holidayRecoveryEnabled).toBe(true);
    expect((await activationOverview(w.auditor)).production.isProduction).toBe(false);
  });
  it("cannot request an activation (there is nothing to approve: it is switched directly)", async () => {
    const w = await world();
    await expect(requestActivation(w.admin, "HOURLY_PAY_ON", "To start")).rejects.toThrow(/not a production company/i);
  });
});

describe("in a production company the switches cannot be turned on directly", () => {
  it("refuses to switch hourly pay on, and the recovery on, and says to ask for an activation; switching off is always allowed", async () => {
    const w = await world();
    await w.makeProduction();
    await expect(setHourlyPayEnabled(w.admin, true)).rejects.toThrow(/activation/i);
    expect(await hourlyPayEnabled(w.t.org.id)).toBe(false);
    await expect(setHourlyPayEnabled(w.founder, true)).rejects.toThrow(/activation/i);
    await expect(setHolidayRecoveryEnabled(w.admin, true, "Because")).rejects.toThrow(/activation|not switched on/i);
    // a company that already had it on can always switch it OFF
    await db.hourlyPaySetting.create({ data: { organizationId: w.t.org.id, enabled: true, changedBy: "x", changedByUserId: "x" } });
    await setHourlyPayEnabled(w.admin, false);
    expect(await hourlyPayEnabled(w.t.org.id)).toBe(false);
  });
});

describe("asking for an activation", () => {
  it("needs the settings right and a reason", async () => {
    const w = await world();
    await w.makeProduction();
    await w.record(["P1", "P2", "P3", "P4", "P5"]);
    await expect(requestActivation(w.auditor, "HOURLY_PAY_ON", "To start")).rejects.toThrow(/permission/);
    await expect(requestActivation(w.admin, "HOURLY_PAY_ON", " ")).rejects.toThrow(/reason/i);
    expect(await db.policyActivation.count({ where: { organizationId: w.t.org.id } })).toBe(0);
  });

  it("is refused, and the refusal kept, while any of P1 to P5 is not recorded as approved: the message names the policy and nothing is switched on", async () => {
    const w = await world();
    await w.makeProduction();
    await w.record(["P1", "P2", "P3", "P4"]); // P5 still OUTSTANDING
    await expect(requestActivation(w.admin, "HOURLY_PAY_ON", "To start")).rejects.toThrow(/P5.*Tax|P5/s);
    const rows = await db.policyActivation.findMany({ where: { organizationId: w.t.org.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "HOURLY_PAY_ON", status: "REFUSED", requestedByUserId: w.admin.userId });
    expect(JSON.stringify(rows[0].gateAtRequest)).toContain("P5");
    expect(await hourlyPayEnabled(w.t.org.id)).toBe(false);
    expect(await w.audit("POLICY_ACTIVATION_REFUSED")).toHaveLength(1);
  });

  it("is refused for 'approved with amendments' on a policy with no setting (P5), for a conflict even with the founder's decision, and for outstanding", async () => {
    const w = await world();
    await w.makeProduction();
    await w.record(["P1", "P2", "P3", "P4", "P5"]);
    await w.record(["P5"], "APPROVED_WITH_AMENDMENTS");
    await expect(requestActivation(w.admin, "HOURLY_PAY_ON", "To start")).rejects.toThrow(/P5.*no setting can carry/s);
    await w.record(["P5"]);
    await w.record(["P2"], "CONFLICT");
    const conflict = await db.policyReview.findFirstOrThrow({ where: { organizationId: w.t.org.id, outcome: "CONFLICT" }, orderBy: { createdAt: "desc" } });
    await recordFounderDecision(w.founder, conflict.id, { kind: "AMEND_POLICY", decision: "Amend the percentage", supportingReference: "Minute 1" });
    await expect(requestActivation(w.admin, "HOURLY_PAY_ON", "To start")).rejects.toThrow(/P2.*not an approval/s);
    expect(await hourlyPayEnabled(w.t.org.id)).toBe(false);
    // a later review that approves it opens the gate
    await w.record(["P2"]);
    const r = await requestActivation(w.admin, "HOURLY_PAY_ON", "To start");
    expect(r.status).toBe("REQUESTED");
  });

  it("is kept as a request when the gate is open, once at a time, and still switches nothing", async () => {
    const w = await world();
    await w.makeProduction();
    await w.record(["P1", "P2", "P3", "P4", "P5"]);
    const r = await requestActivation(w.admin, "HOURLY_PAY_ON", "To start paying by the hour");
    expect(r).toMatchObject({ status: "REQUESTED", requestedByUserId: w.admin.userId });
    expect(r.gateAtRequest).toEqual(expect.arrayContaining([expect.objectContaining({ ref: "P1", status: "APPROVED_AS_BUILT", open: true })]));
    expect(await hourlyPayEnabled(w.t.org.id)).toBe(false);
    await expect(requestActivation(w.admin2, "HOURLY_PAY_ON", "Again")).rejects.toThrow(/already waiting/i);
    const rows = await w.audit("POLICY_ACTIVATION_REQUESTED");
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0])).not.toContain("To start paying by the hour");
  });

  it("is refused when the switch is already on", async () => {
    const w = await world();
    await setHourlyPayEnabled(w.admin, true);
    await w.makeProduction();
    await w.record(["P1", "P2", "P3", "P4", "P5"]);
    await expect(requestActivation(w.admin, "HOURLY_PAY_ON", "To start")).rejects.toThrow(/already on/i);
  });

  it("asks for the recovery only when hourly pay is on, and needs only P6", async () => {
    const w = await world();
    await w.makeProduction();
    await w.record(["P6"]);
    await expect(requestActivation(w.admin, "HOLIDAY_RECOVERY_ON", "To recover overpayments")).rejects.toThrow(/hourly pay is not switched on/i);
    await db.hourlyPaySetting.create({ data: { organizationId: w.t.org.id, enabled: true, changedBy: "x", changedByUserId: "x" } });
    expect((await requestActivation(w.admin, "HOLIDAY_RECOVERY_ON", "To recover overpayments")).status).toBe("REQUESTED");
  });
});

describe("approving an activation: a second person the founder has granted, and nobody else", () => {
  it("no role can approve without a grant, not even the founder or the company administrator", async () => {
    const w = await world();
    await w.makeProduction();
    await w.record(["P1", "P2", "P3", "P4", "P5"]);
    const r = await requestActivation(w.admin2, "HOURLY_PAY_ON", "To start");
    for (const c of [w.admin, w.founder, w.finance, w.hr, w.auditor, w.payroll]) await expect(decideActivation(c, r.id, "APPROVE", "Approved")).rejects.toThrow(/grant|permission/i);
    expect(await hourlyPayEnabled(w.t.org.id)).toBe(false);
    expect((await db.policyActivation.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("REQUESTED");
  });

  it("only the founder grants the right to approve, and a revoked or ended grant counts for nothing", async () => {
    const w = await world();
    await w.makeProduction();
    await w.record(["P1", "P2", "P3", "P4", "P5"]);
    const p = await w.person("PAYROLL_ADMIN", "Would-be Approver");
    await expect(grantPolicyCapability(w.admin, p.user.id, { capability: "APPROVE_ACTIVATION", reason: "To approve" })).rejects.toThrow(/permission/);
    const g = await grantPolicyCapability(w.founder, p.user.id, { capability: "APPROVE_ACTIVATION", reason: "To approve activations" });
    const r = await requestActivation(w.admin, "HOURLY_PAY_ON", "To start");
    await revokePolicyCapability(w.founder, g.id);
    await expect(decideActivation(p.ctx, r.id, "APPROVE", "Approved")).rejects.toThrow(/grant/i);
    const ended = await grantPolicyCapability(w.founder, p.user.id, { capability: "APPROVE_ACTIVATION", reason: "Short" });
    await db.userPolicyGrant.update({ where: { id: ended.id }, data: { endsOn: new Date(Date.now() - 2 * 86400000) } });
    await expect(decideActivation(p.ctx, r.id, "APPROVE", "Approved")).rejects.toThrow(/grant/i);
    expect(await hourlyPayEnabled(w.t.org.id)).toBe(false);
  });

  it("is never the person who asked, even with the grant", async () => {
    const w = await world();
    await w.makeProduction();
    await w.record(["P1", "P2", "P3", "P4", "P5"]);
    const p = await w.approver("Both Roles");
    const r = await requestActivation({ ...p.ctx, role: "COMPANY_ADMIN" }, "HOURLY_PAY_ON", "To start");
    await expect(decideActivation(p.ctx, r.id, "APPROVE", "Approved")).rejects.toThrow(/someone else|asked/i);
    expect(await hourlyPayEnabled(w.t.org.id)).toBe(false);
  });

  it("switches hourly pay on when another granted person approves while the gate is open, and keeps who, when and the gate as it stood", async () => {
    const w = await world();
    await w.makeProduction();
    await w.record(["P1", "P2", "P3", "P4", "P5"]);
    const a = await w.approver();
    const r = await requestActivation(w.admin, "HOURLY_PAY_ON", "To start");
    const done = await decideActivation(a.ctx, r.id, "APPROVE", "Reviews are recorded");
    expect(done).toMatchObject({ status: "APPLIED", decidedByUserId: a.user.id, decisionReason: "Reviews are recorded" });
    expect(done.decidedAt).toBeInstanceOf(Date);
    expect(done.gateAtDecision).toEqual(expect.arrayContaining([expect.objectContaining({ ref: "P5", open: true })]));
    expect(await hourlyPayEnabled(w.t.org.id)).toBe(true);
    const log = await w.audit("POLICY_ACTIVATION_APPROVED");
    expect(log).toHaveLength(1);
    expect(JSON.stringify(log[0])).not.toContain("Reviews are recorded");
    expect((await w.audit("HOURLY_PAY_SWITCH")).length).toBe(1);
    await expect(decideActivation(a.ctx, r.id, "APPROVE", "Again")).rejects.toThrow(/already/i);
  });

  it("switches the recovery on, with the request's reason on the recovery switch", async () => {
    const w = await world();
    await w.makeProduction();
    await db.hourlyPaySetting.create({ data: { organizationId: w.t.org.id, enabled: true, changedBy: "x", changedByUserId: "x" } });
    await w.record(["P6"]);
    const a = await w.approver();
    const r = await requestActivation(w.admin, "HOLIDAY_RECOVERY_ON", "To recover overpayments");
    await decideActivation(a.ctx, r.id, "APPROVE", "P6 is reviewed");
    const row = await db.hourlyPaySetting.findUniqueOrThrow({ where: { organizationId: w.t.org.id } });
    expect(row).toMatchObject({ holidayRecoveryEnabled: true, holidayRecoveryReason: "To recover overpayments" });
  });

  it("looks at the gate again when it approves: a review that has turned into a conflict since the request refuses it, keeps the refusal, and switches nothing", async () => {
    const w = await world();
    await w.makeProduction();
    await w.record(["P1", "P2", "P3", "P4", "P5"]);
    const a = await w.approver();
    const r = await requestActivation(w.admin, "HOURLY_PAY_ON", "To start");
    await w.record(["P3"], "CONFLICT");
    await expect(decideActivation(a.ctx, r.id, "APPROVE", "Approving")).rejects.toThrow(/P3/);
    const row = await db.policyActivation.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.status).toBe("REFUSED");
    expect(JSON.stringify(row.gateAtDecision)).toContain("CONFLICT");
    expect(await hourlyPayEnabled(w.t.org.id)).toBe(false);
    expect(await w.audit("POLICY_ACTIVATION_REFUSED")).toHaveLength(1);
  });

  it("can be declined with a reason, switches nothing, and a new request can follow", async () => {
    const w = await world();
    await w.makeProduction();
    await w.record(["P1", "P2", "P3", "P4", "P5"]);
    const a = await w.approver();
    const r = await requestActivation(w.admin, "HOURLY_PAY_ON", "To start");
    await expect(decideActivation(a.ctx, r.id, "DECLINE", " ")).rejects.toThrow(/reason/i);
    const done = await decideActivation(a.ctx, r.id, "DECLINE", "Not before the January payroll");
    expect(done).toMatchObject({ status: "DECLINED", decidedByUserId: a.user.id });
    expect(await hourlyPayEnabled(w.t.org.id)).toBe(false);
    expect((await requestActivation(w.admin, "HOURLY_PAY_ON", "Asking again")).status).toBe("REQUESTED");
  });

  it("cannot approve another company's request", async () => {
    const a = await world();
    const b = await world();
    await a.makeProduction();
    await a.record(["P1", "P2", "P3", "P4", "P5"]);
    const r = await requestActivation(a.admin, "HOURLY_PAY_ON", "To start");
    const foreign = await b.approver();
    await expect(decideActivation(foreign.ctx, r.id, "APPROVE", "Approved")).rejects.toThrow(/not found|grant/i);
    expect(await hourlyPayEnabled(a.t.org.id)).toBe(false);
  });
});

describe("what a payroll does when it uses a switch that is on without an approval (defence in depth)", () => {
  const BOTH = { hourlyInUse: true, recoveryInUse: true };
  const NEITHER = { hourlyInUse: false, recoveryInUse: false };

  it("raises a CRITICAL finding for a production company that already had hourly pay on and no approved reviews, and nothing for one that is not production", async () => {
    const w = await world();
    await setHourlyPayEnabled(w.admin, true); // switched on before the company became production
    expect(await payrollPolicyFindings(w.t.org.id)).toEqual([]);
    await w.makeProduction();
    const f = await payrollPolicyFindings(w.t.org.id);
    expect(f.map((x) => x.policyRef)).toEqual(["P1", "P2", "P3", "P4", "P5"]); // one for each policy that holds the payroll back (piece G4)
    expect(f[0]).toMatchObject({ code: "POLICY_NOT_APPROVED", severity: "CRITICAL" });
    expect(f[0].message).toContain("P1");
    // nothing about the company's settings was changed
    expect(await hourlyPayEnabled(w.t.org.id)).toBe(true);
    await w.record(["P1", "P2", "P3", "P4", "P5"]);
    expect(await payrollPolicyFindings(w.t.org.id)).toEqual([]);
  });

  it("says nothing about a payroll that uses neither hourly pay nor a recovery, even though the switch is on and the reviews are outstanding", async () => {
    const w = await world();
    await setHourlyPayEnabled(w.admin, true);
    await w.makeProduction();
    expect(await payrollPolicyFindings(w.t.org.id, NEITHER)).toEqual([]);
    expect((await payrollPolicyFindings(w.t.org.id, { hourlyInUse: true, recoveryInUse: false })).length).toBe(5);
  });

  it("refuses to submit, approve or lock a payroll that uses hourly pay, with no override, and keeps the refusal in the audit log; allows it once the reviews are approved", async () => {
    const w = await world();
    await setHourlyPayEnabled(w.admin, true);
    await w.makeProduction();
    for (const step of ["submit", "approve", "lock"] as const) await expect(enforcePolicyGate(w.admin, step, BOTH)).rejects.toThrow(/legal review|policy/i);
    expect((await w.audit("PAYROLL_BLOCKED_UNAPPROVED_POLICY")).length).toBe(3);
    await w.record(["P1", "P2", "P3", "P4", "P5"]);
    await expect(enforcePolicyGate(w.admin, "approve", { hourlyInUse: true, recoveryInUse: false })).resolves.toBeUndefined();
  });

  it("never stops a payroll that uses neither, so a correction for a name or a salary left out of a closed month goes through while every review is outstanding", async () => {
    const w = await world();
    await setHourlyPayEnabled(w.admin, true);
    await w.makeProduction();
    for (const step of ["submit", "approve", "lock"] as const) await expect(enforcePolicyGate(w.admin, step, NEITHER)).resolves.toBeUndefined();
    expect(await w.audit("PAYROLL_BLOCKED_UNAPPROVED_POLICY")).toHaveLength(0);
  });

  it("does not stop a company that is not production, or one with the switches off", async () => {
    const w = await world();
    await setHourlyPayEnabled(w.admin, true);
    await expect(enforcePolicyGate(w.admin, "approve", BOTH)).resolves.toBeUndefined();
    const x = await world();
    await x.makeProduction();
    await expect(enforcePolicyGate(x.admin, "approve", BOTH)).resolves.toBeUndefined();
  });

  it("reads what a run really used: no hourly pay lines and no recovery means neither", async () => {
    expect(await policyUseOfRun("no-such-run")).toEqual({ hourlyInUse: false, recoveryInUse: false });
  });
});

describe("the activation screen's facts", () => {
  it("says what each switch needs, what holds it back, and who may approve", async () => {
    const w = await world();
    await w.makeProduction();
    await w.record(["P1", "P2", "P3", "P4"]);
    const o = await activationOverview(w.auditor);
    const hourly = o.kinds.find((k) => k.kind === "HOURLY_PAY_ON")!;
    expect(hourly).toMatchObject({ on: false });
    expect(hourly.gate.open).toBe(false);
    expect(hourly.gate.blockers.map((b) => b.ref)).toEqual(["P5"]);
    expect(o.kinds.find((k) => k.kind === "HOLIDAY_RECOVERY_ON")!.gate.blockers.map((b) => b.ref)).toEqual(["P6"]);
    expect(o.canApprove).toBe(false);
    await expect(activationOverview(w.t.ctx("EMPLOYEE", null, 9))).rejects.toThrow(/permission/);
  });
});

describe("a company's register", () => {
  it("makes the seven policies when an activation is looked at for the first time (nothing to approve against otherwise)", async () => {
    const w = await world();
    await w.makeProduction();
    await activationOverview(w.auditor);
    await ensurePolicyRegister(w.t.org.id);
    expect(await db.payrollPolicy.count({ where: { organizationId: w.t.org.id, ref: { in: ALL } } })).toBe(7);
  });
});
