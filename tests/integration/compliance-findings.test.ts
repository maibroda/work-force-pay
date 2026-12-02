import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { listComplianceFindings, listFindingAssignees, updateComplianceFinding } from "@/server/services/compliance-findings";
import { createPeriod, openCriticalCount } from "@/server/services/payroll";
import { isolatedOrg, uid } from "../helpers";

/**
 * Legal governance, PIECE G4 (the founder's choices of 2026-12-03): the compliance findings of a payroll have an owner and a follow-up status that payroll and finance people (and the administrators) can set. The status is for TRACKING ONLY: it never clears a
 * finding, never overrides one and never unblocks a payroll. Everything is for one company; every company, person and note is invented. The findings are put into a calculated payroll directly (the pay engine's own findings are covered by the payroll tests).
 */
async function world() {
  const t = await isolatedOrg();
  const payroll = t.ctx("PAYROLL_ADMIN", null, 1);
  const finance = t.ctx("FINANCE", null, 2);
  const admin = t.ctx("COMPANY_ADMIN", null, 3);
  const founder = t.ctx("SUPER_ADMIN", null, 4);
  const auditor = t.ctx("AUDITOR", null, 5);
  const hr = t.ctx("HR_ADMIN", null, 6);
  const employee = t.ctx("EMPLOYEE", null, 7);
  const period = await createPeriod(payroll, 2027, 1);
  const run = (status: "CALCULATED" | "SUPERSEDED" = "CALCULATED", runNumber = 1) => db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber, type: "REGULAR", status, description: "Test payroll" } });
  const base = (runId: string) => ({ organizationId: t.org.id, runId, category: "COMPLIANCE", severity: "CRITICAL" as const, code: "POLICY_NOT_APPROVED" });
  const finding = (runId: string, policyRef = "P2") => db.payrollValidationIssue.create({ data: { ...base(runId), message: `The legal review of ${policyRef} is not recorded as approved as built.`, policyRef, recommendedAction: `Ask the adviser for the legal review of ${policyRef}.`, followUp: "OPEN" } });
  const person = (name: string, over: { active?: boolean; organizationId?: string } = {}) => db.user.create({ data: { organizationId: over.organizationId ?? t.org.id, email: `${uid()}@findings.test`, name, passwordHash: "x", role: "PAYROLL_ADMIN", active: over.active ?? true } });
  const audit = (action: string) => db.auditLog.findMany({ where: { organizationId: t.org.id, action } });
  return { t, payroll, finance, admin, founder, auditor, hr, employee, period, run, base, finding, person, audit };
}

describe("seeing the compliance findings", () => {
  it("lists the findings that are about a policy, on payrolls that have not been replaced, and nothing else", async () => {
    const w = await world();
    const current = await w.run("CALCULATED", 1);
    const old = await w.run("SUPERSEDED", 2);
    const p2 = await w.finding(current.id, "P2");
    await w.finding(current.id, "P3");
    await w.finding(old.id, "P4"); // a payroll that was calculated again since
    await db.payrollValidationIssue.create({ data: { ...w.base(current.id), category: "SALARY", code: "SOMETHING_ELSE", message: "A finding that is not about a policy." } });
    const list = await listComplianceFindings(w.auditor);
    expect(list.map((f) => f.policyRef).sort()).toEqual(["P2", "P3"]);
    expect(list.find((f) => f.id === p2.id)).toMatchObject({ followUp: "OPEN", severity: "CRITICAL", code: "POLICY_NOT_APPROVED" });
  });

  it("is for people who may see the register: the auditor, payroll, finance, HR and the administrators can; an employee cannot", async () => {
    const w = await world();
    for (const c of [w.auditor, w.payroll, w.finance, w.hr, w.admin, w.founder]) await expect(listComplianceFindings(c)).resolves.toEqual([]);
    await expect(listComplianceFindings(w.employee)).rejects.toThrow(/permission/);
  });

  it("never shows another company's findings", async () => {
    const a = await world();
    const b = await world();
    await a.finding((await a.run()).id, "P2");
    expect(await listComplianceFindings(b.auditor)).toEqual([]);
    expect(await listComplianceFindings(a.auditor)).toHaveLength(1);
  });

  it("offers only the active users of the company as owners", async () => {
    const w = await world();
    const active = await w.person("Ada Payroll");
    await w.person("Left Company", { active: false });
    const other = await world();
    await other.person("Other Company Person");
    expect((await listFindingAssignees(w.payroll)).map((u) => u.name)).toEqual([active.name]);
  });
});

describe("who may give an owner and update the follow-up", () => {
  it("payroll, finance, the company administrator and the founder can; the auditor, HR and an employee cannot", async () => {
    const w = await world();
    const f = await w.finding((await w.run()).id);
    for (const c of [w.payroll, w.finance, w.admin, w.founder]) await expect(updateComplianceFinding(c, f.id, { followUp: "IN_PROGRESS" })).resolves.toBeTruthy();
    for (const c of [w.auditor, w.hr, w.employee]) await expect(updateComplianceFinding(c, f.id, { followUp: "ACTION_TAKEN" })).rejects.toThrow(/permission/);
    expect((await db.payrollValidationIssue.findUniqueOrThrow({ where: { id: f.id } })).followUp).toBe("IN_PROGRESS");
  });
});

describe("updating a finding", () => {
  it("gives it an owner and a status with a note, and keeps who did it and when", async () => {
    const w = await world();
    const f = await w.finding((await w.run()).id);
    const ada = await w.person("Ada Payroll");
    const done = await updateComplianceFinding(w.payroll, f.id, { assignToUserId: ada.id, followUp: "WAITING_FOR_ADVICE", note: "Asked the adviser on 3 December" });
    expect(done).toMatchObject({ assignedTo: "Ada Payroll", assignedToUserId: ada.id, followUp: "WAITING_FOR_ADVICE", followUpNote: "Asked the adviser on 3 December", followUpBy: w.payroll.name, followUpByUserId: w.payroll.userId });
    expect(done.assignedAt).toBeInstanceOf(Date);
    expect(done.followUpAt).toBeInstanceOf(Date);
  });

  it("keeps the owner when none is given, takes the owner off with an empty one, and does not move the owner's date when the same person is chosen again", async () => {
    const w = await world();
    const f = await w.finding((await w.run()).id);
    const ada = await w.person("Ada Payroll");
    const first = await updateComplianceFinding(w.payroll, f.id, { assignToUserId: ada.id, followUp: "OPEN" });
    const kept = await updateComplianceFinding(w.finance, f.id, { followUp: "IN_PROGRESS" });
    expect(kept.assignedToUserId).toBe(ada.id);
    expect(kept.assignedAt?.getTime()).toBe(first.assignedAt?.getTime());
    const same = await updateComplianceFinding(w.finance, f.id, { assignToUserId: ada.id, followUp: "IN_PROGRESS" });
    expect(same.assignedAt?.getTime()).toBe(first.assignedAt?.getTime());
    const cleared = await updateComplianceFinding(w.finance, f.id, { assignToUserId: "", followUp: "OPEN" });
    expect(cleared).toMatchObject({ assignedTo: null, assignedToUserId: null, assignedAt: null });
  });

  it("refuses an owner who is not an active user of this company, and a status that is not one of the four", async () => {
    const w = await world();
    const f = await w.finding((await w.run()).id);
    const gone = await w.person("Left Company", { active: false });
    const other = await world();
    const stranger = await other.person("Other Company Person", { organizationId: other.t.org.id });
    await expect(updateComplianceFinding(w.payroll, f.id, { assignToUserId: gone.id, followUp: "OPEN" })).rejects.toThrow(/active users/);
    await expect(updateComplianceFinding(w.payroll, f.id, { assignToUserId: stranger.id, followUp: "OPEN" })).rejects.toThrow(/active users/);
    await expect(updateComplianceFinding(w.payroll, f.id, { assignToUserId: "no-such-user", followUp: "OPEN" })).rejects.toThrow(/active users/);
    for (const bad of ["RESOLVED", "CLEARED", ""]) await expect(updateComplianceFinding(w.payroll, f.id, { followUp: bad })).rejects.toThrow(/status/i);
    await expect(updateComplianceFinding(w.payroll, f.id, { followUp: "OPEN", note: "x".repeat(501) })).rejects.toThrow(/500/);
    const row = await db.payrollValidationIssue.findUniqueOrThrow({ where: { id: f.id } });
    expect(row).toMatchObject({ followUp: "OPEN", assignedToUserId: null, followUpBy: null });
  });

  it("works only on a finding about a policy, and only in the company's own payrolls", async () => {
    const a = await world();
    const b = await world();
    const run = await a.run();
    const plain = await db.payrollValidationIssue.create({ data: { ...a.base(run.id), category: "SALARY", code: "SOMETHING_ELSE", message: "Not about a policy." } });
    const mine = await a.finding(run.id);
    await expect(updateComplianceFinding(a.payroll, plain.id, { followUp: "OPEN" })).rejects.toThrow(/not found/);
    await expect(updateComplianceFinding(b.payroll, mine.id, { followUp: "OPEN" })).rejects.toThrow(/not found/);
    await expect(updateComplianceFinding(a.payroll, "no-such-finding", { followUp: "OPEN" })).rejects.toThrow(/not found/);
  });

  it("is audited with the policy, the run, the owner's id and the statuses; the note is not in the audit log", async () => {
    const w = await world();
    const run = await w.run();
    const f = await w.finding(run.id, "P4");
    const ada = await w.person("Ada Payroll");
    await updateComplianceFinding(w.payroll, f.id, { assignToUserId: ada.id, followUp: "IN_PROGRESS", note: "SECRET-NOTE asked the adviser" });
    const log = await w.audit("COMPLIANCE_FINDING_UPDATED");
    expect(log).toHaveLength(1);
    expect(log[0].newValue).toMatchObject({ policy: "P4", runId: run.id, followUp: "IN_PROGRESS", assignedToUserId: ada.id });
    expect(log[0].oldValue).toMatchObject({ followUp: "OPEN", assignedToUserId: null });
    expect(JSON.stringify(log[0])).not.toContain("SECRET-NOTE");
  });
});

describe("the follow-up is for tracking only", () => {
  it("never clears a finding or unblocks a payroll: the open critical findings are the same whatever the status", async () => {
    const w = await world();
    const run = await w.run();
    const f = await w.finding(run.id);
    expect(await openCriticalCount(run.id)).toBe(1);
    for (const status of ["IN_PROGRESS", "WAITING_FOR_ADVICE", "ACTION_TAKEN"]) {
      await updateComplianceFinding(w.payroll, f.id, { followUp: status });
      expect(await openCriticalCount(run.id)).toBe(1);
    }
    const row = await db.payrollValidationIssue.findUniqueOrThrow({ where: { id: f.id } });
    expect(row).toMatchObject({ resolved: false, overridden: false, severity: "CRITICAL" });
    expect(await listComplianceFindings(w.auditor)).toHaveLength(1);
  });
});
