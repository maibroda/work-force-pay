import { describe, expect, it } from "vitest";
import { carryOverFollowUp, FOLLOW_UPS, FOLLOW_UP_LABELS, recommendedAction, validateFollowUpUpdate, type CarriedFollowUp } from "@/lib/compliance-findings";
import { activationFindings, assessGate, type PolicyStatuses, type PolicyValues } from "@/lib/policy-activation";
import type { ValuesCheck } from "@/lib/policy-values";

/** Legal governance, PIECE G4: compliance findings in a payroll: one per policy, with a policy reference, a plain "what to do" line, and an owner and follow-up status that are kept across a recalculation. Pure: invented examples only. */
const MATCH: ValuesCheck = { state: "MATCH", differences: [] };
const NO_SETTINGS: ValuesCheck = { state: "NO_SETTINGS", differences: [] };
const DIFFERENT: ValuesCheck = { state: "DIFFERENT", differences: [{ key: "hourlyLeavePct", label: "Leave pay percentage", where: "payroll rule 2027.1", approved: "2.5%", actual: "3%" }] };
const MISSING: ValuesCheck = { state: "MISSING", differences: [] };
const approvedAll = (over: PolicyStatuses = {}): PolicyStatuses => ({ P1: "APPROVED_AS_BUILT", P2: "APPROVED_AS_BUILT", P3: "APPROVED_AS_BUILT", P4: "APPROVED_AS_BUILT", P5: "APPROVED_AS_BUILT", P6: "APPROVED_AS_BUILT", ...over });
const valuesAll = (over: PolicyValues = {}): PolicyValues => ({ P1: MATCH, P2: MATCH, P3: MATCH, P4: MATCH, P5: NO_SETTINGS, P6: MATCH, ...over });
const base = { production: true, hourlyInUse: true, recoveryInUse: false };

describe("one compliance finding for each policy that holds a payroll back", () => {
  it("raises one finding per policy that is not approved, each with its policy reference, and none for the policies that are", () => {
    const f = activationFindings({ ...base, statuses: approvedAll({ P2: "OUTSTANDING", P4: "CONFLICT" }), values: valuesAll() });
    expect(f.map((x) => x.policyRef)).toEqual(["P2", "P4"]);
    for (const x of f) expect(x).toMatchObject({ code: "POLICY_NOT_APPROVED", severity: "CRITICAL", category: "COMPLIANCE" });
    expect(f[0].message).toContain("P2 Leave pay for hourly employees");
    expect(f[0].message).not.toContain("P4");
  });

  it("raises five findings for hourly pay when every review is outstanding, and one for the recovery when P6 is not approved", () => {
    expect(activationFindings({ ...base, statuses: {}, values: {} }).map((x) => x.policyRef)).toEqual(["P1", "P2", "P3", "P4", "P5"]);
    const r = activationFindings({ production: true, hourlyInUse: false, recoveryInUse: true, statuses: approvedAll({ P6: "CONFLICT" }), values: valuesAll() });
    expect(r.map((x) => x.policyRef)).toEqual(["P6"]);
    expect(r[0].message).toContain("recovery");
  });

  it("says what differs when a setting no longer matches the approved values", () => {
    const f = activationFindings({ ...base, statuses: approvedAll(), values: valuesAll({ P2: DIFFERENT }) });
    expect(f).toHaveLength(1);
    expect(f[0].policyRef).toBe("P2");
    expect(f[0].message).toContain("Leave pay percentage is 3% in payroll rule 2027.1");
  });

  it("keeps every earlier promise: nothing for a company that is not production or a payroll that uses neither, and no claim of legal approval", () => {
    expect(activationFindings({ ...base, production: false, statuses: {}, values: {} })).toEqual([]);
    expect(activationFindings({ ...base, hourlyInUse: false, statuses: {}, values: {} })).toEqual([]);
    expect(activationFindings({ ...base, statuses: approvedAll(), values: valuesAll() })).toEqual([]);
    const text = JSON.stringify(activationFindings({ ...base, statuses: {}, values: {} }));
    expect(text).not.toMatch(/legally approved|compliant with the law/i);
    expect(text).toMatch(/No setting or pay figure has been changed/);
  });

  it("gives the gate's blockers the state of their values, so the action can be chosen", () => {
    const g = assessGate("HOURLY_PAY_ON", approvedAll(), valuesAll({ P2: DIFFERENT, P3: MISSING }));
    expect(g.blockers.map((b) => [b.ref, b.values])).toEqual([["P2", "DIFFERENT"], ["P3", "MISSING"]]);
  });
});

describe("the plain 'what to do' line", () => {
  const act = (status: string, values?: string) => recommendedAction({ ref: "P2", name: "Leave pay for hourly employees", status: status as never, values: values as never });

  it("tells the payroll team which of the three things to do, and never gives a legal view", () => {
    expect(act("OUTSTANDING")).toMatch(/adviser.*review.*recorded/i);
    expect(act("CONFLICT")).toMatch(/conflict.*founder.*later review/i);
    expect(act("APPROVED_AS_BUILT", "MISSING")).toMatch(/new review.*approved values/i);
    expect(act("APPROVED_AS_BUILT", "DIFFERENT")).toMatch(/put .* back.*or ask the adviser/i);
    expect(act("APPROVED_WITH_AMENDMENTS", "DIFFERENT")).toMatch(/amended values/i);
    expect(act("APPROVED_WITH_AMENDMENTS", "NO_SETTINGS")).toMatch(/own plan.*founder/i);
    for (const s of ["OUTSTANDING", "CONFLICT", "APPROVED_AS_BUILT", "APPROVED_WITH_AMENDMENTS"]) expect(act(s, "DIFFERENT")).not.toMatch(/lawful|legally|compliant/i);
  });

  it("names the policy and the page where the review is recorded", () => {
    expect(act("OUTSTANDING")).toContain("P2");
    expect(act("OUTSTANDING")).toMatch(/Compliance/);
  });
});

describe("the follow-up statuses are for tracking only", () => {
  it("are open, in progress, waiting for the adviser's advice, and action taken: none of them is 'resolved'", () => {
    expect([...FOLLOW_UPS]).toEqual(["OPEN", "IN_PROGRESS", "WAITING_FOR_ADVICE", "ACTION_TAKEN"]);
    expect(Object.keys(FOLLOW_UP_LABELS)).toEqual([...FOLLOW_UPS]);
    expect(JSON.stringify(FOLLOW_UP_LABELS)).not.toMatch(/resolved|cleared|closed/i);
  });

  it("accepts a known status with an optional short note, and refuses anything else", () => {
    expect(validateFollowUpUpdate({ followUp: "IN_PROGRESS", note: "Asked the adviser on 3 December" })).toEqual([]);
    expect(validateFollowUpUpdate({ followUp: "ACTION_TAKEN" })).toEqual([]);
    expect(validateFollowUpUpdate({ followUp: "RESOLVED" }).join(" ")).toMatch(/status/i);
    expect(validateFollowUpUpdate({ followUp: "" }).join(" ")).toMatch(/status/i);
    expect(validateFollowUpUpdate({ followUp: "OPEN", note: "x".repeat(501) }).join(" ")).toMatch(/500/);
  });
});

describe("keeping the owner and the follow-up across a recalculation", () => {
  const carried = (over: Partial<CarriedFollowUp> = {}): CarriedFollowUp => ({
    policyRef: "P2",
    assignedTo: "Ada Payroll",
    assignedToUserId: "u1",
    assignedAt: new Date("2026-12-03T09:00:00Z"),
    followUp: "WAITING_FOR_ADVICE",
    followUpNote: "Asked the adviser",
    followUpBy: "Bayo Finance",
    followUpByUserId: "u2",
    followUpAt: new Date("2026-12-03T10:00:00Z"),
    ...over,
  });
  const fresh = (ref: string | null) => ({ code: "POLICY_NOT_APPROVED", message: `finding ${ref}`, policyRef: ref });

  it("gives a new finding for the same policy the owner and the follow-up it had, and starts a policy finding with no history as OPEN", () => {
    const out = carryOverFollowUp([fresh("P2"), fresh("P3"), fresh(null)], [carried()]);
    expect(out[0]).toMatchObject({ policyRef: "P2", assignedTo: "Ada Payroll", assignedToUserId: "u1", followUp: "WAITING_FOR_ADVICE", followUpNote: "Asked the adviser", followUpBy: "Bayo Finance" });
    expect(out[1]).toMatchObject({ policyRef: "P3", assignedTo: null, assignedToUserId: null, followUp: "OPEN", followUpNote: null });
    expect(out[2]).toMatchObject({ policyRef: null, assignedTo: null, followUp: null });
  });

  it("uses the most recently updated follow-up when a policy had several", () => {
    const older = carried({ assignedTo: "Old Owner", followUpAt: new Date("2026-12-01T00:00:00Z") });
    const newer = carried({ assignedTo: "New Owner", followUpAt: new Date("2026-12-05T00:00:00Z") });
    expect(carryOverFollowUp([fresh("P2")], [newer, older])[0].assignedTo).toBe("New Owner");
    expect(carryOverFollowUp([fresh("P2")], [older, newer])[0].assignedTo).toBe("New Owner");
  });

  it("changes nothing else about the finding", () => {
    const [x] = carryOverFollowUp([fresh("P2")], [carried()]);
    expect(x.code).toBe("POLICY_NOT_APPROVED");
    expect(x.message).toBe("finding P2");
  });
});
