import { describe, expect, it } from "vitest";
import { activationFindings, assessGate, blockReason, isProductionCompany, reasonProblem, REQUIRED_POLICIES, type PolicyStatuses } from "@/lib/policy-activation";

/** Legal governance, PIECE G2: the pure rules of the activation gate. No company, no database: the statuses are invented. */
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

  it("does not open for 'approved with amendments' yet, and says the approved values come with piece G3", () => {
    const g = assessGate("HOLIDAY_RECOVERY_ON", { P6: "APPROVED_WITH_AMENDMENTS" });
    expect(g.open).toBe(false);
    expect(g.blockers[0].reason).toMatch(/G3/);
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
  it("raises one CRITICAL finding for a payroll that uses hourly pay, naming the policies, and changes nothing", () => {
    const f = activationFindings(base);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ code: "POLICY_NOT_APPROVED", severity: "CRITICAL", category: "COMPLIANCE" });
    expect(f[0].message).toContain("P1");
    expect(f[0].message).toContain("P5");
    expect(f[0].message).not.toContain("P6");
    expect(f[0].message).toMatch(/No setting or pay figure has been changed/);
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
