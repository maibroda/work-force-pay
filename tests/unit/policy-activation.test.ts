import { describe, expect, it } from "vitest";
import { activationFindings, assessGate, blockReason, gateSnapshot, isProductionCompany, reasonProblem, REQUIRED_POLICIES, type PolicyStatuses, type PolicyValues } from "@/lib/policy-activation";
import type { ValuesCheck } from "@/lib/policy-values";

/** Legal governance, PIECE G2: the pure rules of the activation gate. No company, no database: the statuses are invented. */
const MATCH: ValuesCheck = { state: "MATCH", differences: [] };
const MISSING: ValuesCheck = { state: "MISSING", differences: [] };
const NO_SETTINGS: ValuesCheck = { state: "NO_SETTINGS", differences: [] };
const DIFFERENT: ValuesCheck = { state: "DIFFERENT", differences: [{ key: "hourlyLeavePct", label: "Leave pay percentage", where: "payroll rule 2027.1", approved: "2.5%", actual: "3%" }] };
const all = (s: PolicyStatuses["P1"]): PolicyStatuses => ({ P1: s, P2: s, P3: s, P4: s, P5: s, P6: s, P7: s });

describe("which reviews each switch needs", () => {
  it("hourly pay needs P1 to P5 and the recovery needs P6, as the founder chose", () => {
    expect(REQUIRED_POLICIES.HOURLY_PAY_ON).toEqual(["P1", "P2", "P3", "P4", "P5"]);
    expect(REQUIRED_POLICIES.HOLIDAY_RECOVERY_ON).toEqual(["P6"]);
  });
});

describe("what opens the gate", () => {
  it("only APPROVED_AS_BUILT opens it", () => {
    expect(blockReason("APPROVED_AS_BUILT")).toBeNull();
    for (const s of ["OUTSTANDING", "CONFLICT", "APPROVED_WITH_AMENDMENTS"] as const) expect(blockReason(s)).toMatch(/\w/);
    // with the values of the review compared (piece G3) approved as built needs them to match, and amendments open it only when they do
    expect(blockReason("APPROVED_AS_BUILT", MATCH)).toBeNull();
    expect(blockReason("APPROVED_WITH_AMENDMENTS", MATCH)).toBeNull();
  });

  it("is open when every required policy is approved as built, and a policy that is not required does not matter", () => {
    const s = { ...all("APPROVED_AS_BUILT"), P7: "OUTSTANDING" as const };
    expect(assessGate("HOURLY_PAY_ON", s)).toMatchObject({ open: true, blockers: [] });
    expect(assessGate("HOLIDAY_RECOVERY_ON", { P6: "APPROVED_AS_BUILT" }).open).toBe(true);
  });

  it("is closed when one required policy is not approved, naming it and saying why", () => {
    const g = assessGate("HOURLY_PAY_ON", { ...all("APPROVED_AS_BUILT"), P3: "OUTSTANDING" });
    expect(g.open).toBe(false);
    expect(g.blockers).toHaveLength(1);
    expect(g.blockers[0]).toMatchObject({ ref: "P3", name: "Three-month averaging on gross earnings", status: "OUTSTANDING" });
  });

  it("treats a policy with no status as outstanding, so a missing record can never open it", () => {
    const g = assessGate("HOURLY_PAY_ON", {});
    expect(g.open).toBe(false);
    expect(g.blockers.map((b) => b.ref)).toEqual(["P1", "P2", "P3", "P4", "P5"]);
  });

  it("does not open for a conflict, and says the founder's decision is not an approval", () => {
    const g = assessGate("HOLIDAY_RECOVERY_ON", { P6: "CONFLICT" });
    expect(g.open).toBe(false);
    expect(g.blockers[0].reason).toMatch(/not an approval/);
  });

  it("does not open for 'approved with amendments' unless the approved values are recorded AND match what is configured (piece G3)", () => {
    const g = assessGate("HOLIDAY_RECOVERY_ON", { P6: "APPROVED_WITH_AMENDMENTS" });
    expect(g.open).toBe(false);
    expect(g.blockers[0].reason).toMatch(/no setting|behaviour/);
    expect(assessGate("HOLIDAY_RECOVERY_ON", { P6: "APPROVED_WITH_AMENDMENTS" }, { P6: MATCH }).open).toBe(true);
  });
});

describe("what a production company is", () => {
  it("is a bureau client with an ACTIVE engagement, or a company a super administrator has flagged", () => {
    expect(isProductionCompany({ isProduction: false, bureauOrganizationId: "b", engagementStatus: "ACTIVE" })).toBe(true);
    expect(isProductionCompany({ isProduction: true, bureauOrganizationId: null, engagementStatus: null })).toBe(true);
  });
  it("is not a company that is still onboarding, has no bureau, or has not been flagged", () => {
    expect(isProductionCompany({ isProduction: false, bureauOrganizationId: "b", engagementStatus: "ONBOARDING" })).toBe(false);
    expect(isProductionCompany({ isProduction: false, bureauOrganizationId: null, engagementStatus: "ACTIVE" })).toBe(false);
    expect(isProductionCompany({ isProduction: false, bureauOrganizationId: null, engagementStatus: null })).toBe(false);
  });
});

describe("what a payroll says about a switch that is on without an approval", () => {
  const base = { production: true, hourlyInUse: true, recoveryInUse: false, statuses: all("OUTSTANDING") };
  it("raises a CRITICAL finding for each policy that holds back a payroll that uses hourly pay (P1 to P5, piece G4), and changes nothing", () => {
    const f = activationFindings(base);
    expect(f.map((x) => x.policyRef)).toEqual(["P1", "P2", "P3", "P4", "P5"]);
    for (const x of f) {
      expect(x).toMatchObject({ code: "POLICY_NOT_APPROVED", severity: "CRITICAL", category: "COMPLIANCE" });
      expect(x.message).toContain(x.policyRef);
      expect(x.message).not.toContain("P6");
      expect(x.message).toMatch(/No setting or pay figure has been changed/);
    }
  });
  it("raises a finding for the recovery when a payroll takes one and P6 is not approved", () => {
    const f = activationFindings({ ...base, recoveryInUse: true, statuses: { ...all("APPROVED_AS_BUILT"), P6: "CONFLICT" } });
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain("recovery");
    expect(f[0].message).toContain("P6");
  });
  it("says nothing for a company that is not production, a payroll that uses neither (a supplementary payroll for a name or salary left out of a closed month, say), or approved policies", () => {
    expect(activationFindings({ ...base, production: false })).toEqual([]);
    expect(activationFindings({ ...base, hourlyInUse: false })).toEqual([]);
    expect(activationFindings({ ...base, statuses: all("APPROVED_AS_BUILT") })).toEqual([]);
  });
  it("never calls anything legally approved", () => {
    const text = JSON.stringify(activationFindings({ ...base, recoveryInUse: true }));
    expect(text).not.toMatch(/legally approved|compliant with the law/i);
  });
});

describe("a reason", () => {
  it("needs at least three characters", () => {
    expect(reasonProblem("", "switching it on")).toMatch(/reason/);
    expect(reasonProblem("  ab ", "switching it on")).toMatch(/reason/);
    expect(reasonProblem("To go live in January", "switching it on")).toBeNull();
  });
});

describe("the approved values and the gate (piece G3)", () => {
  const statuses = (over: PolicyStatuses = {}): PolicyStatuses => ({ P1: "APPROVED_AS_BUILT", P2: "APPROVED_AS_BUILT", P3: "APPROVED_AS_BUILT", P4: "APPROVED_AS_BUILT", P5: "APPROVED_AS_BUILT", ...over });
  const values = (over: PolicyValues = {}): PolicyValues => ({ P1: MATCH, P2: MATCH, P3: MATCH, P4: MATCH, P5: NO_SETTINGS, ...over });

  it("approved as built opens the gate when the configured values are the approved ones, or the policy has no setting", () => {
    expect(assessGate("HOURLY_PAY_ON", statuses(), values())).toMatchObject({ open: true, blockers: [] });
  });

  it("approved as built does not open it when the review recorded no values: what was approved cannot be compared", () => {
    const g = assessGate("HOURLY_PAY_ON", statuses(), values({ P2: MISSING }));
    expect(g.open).toBe(false);
    expect(g.blockers).toHaveLength(1);
    expect(g.blockers[0]).toMatchObject({ ref: "P2", status: "APPROVED_AS_BUILT" });
    expect(g.blockers[0].reason).toMatch(/without the approved values/);
  });

  it("a setting changed after the review re-opens it: the gate closes and names what differs", () => {
    const g = assessGate("HOURLY_PAY_ON", statuses(), values({ P2: DIFFERENT }));
    expect(g.open).toBe(false);
    expect(g.blockers[0].reason).toMatch(/no longer matches the values approved/);
    expect(g.blockers[0].reason).toContain("Leave pay percentage is 3% in payroll rule 2027.1");
  });

  it("approved with amendments opens the gate only with matching values, and never for a policy with no setting", () => {
    expect(assessGate("HOURLY_PAY_ON", statuses({ P2: "APPROVED_WITH_AMENDMENTS" }), values()).open).toBe(true);
    const diff = assessGate("HOURLY_PAY_ON", statuses({ P2: "APPROVED_WITH_AMENDMENTS" }), values({ P2: DIFFERENT }));
    expect(diff.open).toBe(false);
    expect(diff.blockers[0].reason).toMatch(/amendments/);
    const none = assessGate("HOURLY_PAY_ON", statuses({ P5: "APPROVED_WITH_AMENDMENTS" }), values());
    expect(none.open).toBe(false);
    expect(none.blockers[0].reason).toMatch(/no setting|behaviour/);
    expect(assessGate("HOURLY_PAY_ON", statuses({ P2: "APPROVED_WITH_AMENDMENTS" }), values({ P2: MISSING })).blockers[0].reason).toMatch(/not recorded|without/);
  });

  it("outstanding and a conflict stay closed whatever the values say", () => {
    expect(assessGate("HOURLY_PAY_ON", statuses({ P2: "OUTSTANDING" }), values()).open).toBe(false);
    expect(assessGate("HOURLY_PAY_ON", statuses({ P2: "CONFLICT" }), values()).open).toBe(false);
  });

  it("keeps the values' state on the record of the gate", () => {
    const snap = gateSnapshot("HOURLY_PAY_ON", statuses(), values({ P2: DIFFERENT }));
    expect(snap.find((x) => x.ref === "P2")).toEqual({ ref: "P2", status: "APPROVED_AS_BUILT", open: false, values: "DIFFERENT" });
    expect(snap.find((x) => x.ref === "P5")).toMatchObject({ open: true, values: "NO_SETTINGS" });
  });

  it("a payroll that pays hourly pay says so when a setting differs from the approved values", () => {
    const f = activationFindings({ production: true, hourlyInUse: true, recoveryInUse: false, statuses: statuses(), values: values({ P2: DIFFERENT }) });
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain("P2");
    expect(f[0].message).toContain("Leave pay percentage is 3%");
  });
});
