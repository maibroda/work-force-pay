import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { can, type Role } from "@/lib/auth/permissions";
import { createEmployee } from "@/server/services/employees";
import { setMetricTarget } from "@/server/services/metric-targets";
import { executiveDashboard } from "@/server/services/hr-metrics";
import { productivityReport } from "@/server/services/productivity";
import { freezeScorecard, frozenMonths, scorecard } from "@/server/services/scorecard";
import { alertOwnerOptions, alertsSystemCtx, listAlerts, raiseAlerts, runAlertsForOrg, updateAlert } from "@/server/services/analytics-alerts";
import { isolatedOrg, uid } from "../helpers";

// every email the service sends is caught here instead of going out
const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: string; subject: string; text: string; html: string }>, failFor: new Set<string>() }));
vi.mock("@/lib/email", async (orig) => ({
  ...(await orig<typeof import("@/lib/email")>()),
  sendEmail: async (m: { to: string; subject: string; text: string; html: string }) => {
    if (mail.failFor.has(m.to)) throw new Error("mailbox unavailable");
    mail.sent.push(m);
  },
}));
beforeEach(() => {
  mail.sent.length = 0;
  mail.failFor.clear();
});

/**
 * HR analytics, PIECE A7 (the founder's choices of 2026-12-03): the one-page scorecard (ten figures, previous month, target, status; a manual "freeze this month") and the alerts (a month's figure that misses its
 * target; owner, due day, status and note; a monthly email that names figures, never a person). "Today" is fixed at 2026-11-05 so October is a finished month. All people and amounts are invented.
 *
 * October 2026 (previous: September). Four employees since 2020 and a fifth from 10 Oct: direct headcount 4 on 30 Sep and 5 on 31 Oct. Workforce cost: October 2,000,000.00, September 1,500,000.00.
 * Absenteeism: September 1 absent of 5 scheduled = 20.0%; October 1 of 10 = 10.0%. Targets (from 1 Jan): absenteeism 8 (lower is better: MISSED), post coverage 95 and time to fill 30 (neither has a figure: UNKNOWN).
 * One closed survey in October with six answers to the 0 to 10 question: four 10s, one 8, one 3 = 4 promoters, 1 passive, 1 detractor: eNPS (4 - 1) / 6 = 50.
 */
const TODAY = "2026-11-05";
const NOW = new Date(`${TODAY}T08:00:00Z`);
const day = (s: string) => new Date(`${s}T00:00:00Z`);

async function world() {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN");
  const analyst = t.ctx("COMPANY_ADMIN");
  const mk = (name: string, employmentDate: string) => createEmployee(hr, { firstName: name, lastName: "Zzperson", employmentDate, categoryId: t.guardId } as never);
  const [e1, e2, e3, e4] = [await mk("Emp1", "2020-01-01"), await mk("Emp2", "2020-01-01"), await mk("Emp3", "2020-01-01"), await mk("Emp4", "2020-01-01")];
  await mk("Emp5", "2026-10-10");

  const period = (month: number) => db.payrollPeriod.create({ data: { organizationId: t.org.id, name: `2026-${month}`, year: 2026, month, startDate: day(`2026-${String(month).padStart(2, "0")}-01`), endDate: day(`2026-${String(month).padStart(2, "0")}-28`) } });
  const run = (periodId: string, status: string, cost: string) => db.payrollRun.create({ data: { organizationId: t.org.id, periodId, runNumber: 1, status, type: "REGULAR", totalEmployerCost: cost } as never });
  await run((await period(10)).id, "APPROVED", "2000000.00");
  await run((await period(9)).id, "LOCKED", "1500000.00");

  const client = await db.client.create({ data: { organizationId: t.org.id, code: `C${uid()}${uid()}`, name: `Client ${uid()}` } });
  const con = await db.contract.create({ data: { organizationId: t.org.id, clientId: client.id, contractNumber: `K-${uid()}${uid()}`, name: "Guarding", startDate: day("2026-01-01") } });
  const beat = await db.beat.create({ data: { organizationId: t.org.id, clientId: client.id, contractId: con.id, code: `B${uid()}${uid()}`, name: `Site ${uid()}` } });
  const reg = (emp: { id: string }, date: string, status: string) =>
    db.workRegister.create({ data: { organizationId: t.org.id, date: day(date), employeeId: emp.id, clientId: client.id, contractId: con.id, beatId: beat.id, categoryId: t.guardId, attendanceStatus: status, recordedBy: "test" } as never });
  for (const e of [e1, e2, e3, e4]) await reg(e, "2026-09-10", "PRESENT");
  await reg(e1, "2026-09-11", "ABSENT");
  for (const e of [e1, e2, e3, e4]) await reg(e, "2026-10-05", "PRESENT");
  for (const e of [e1, e2, e3, e4]) await reg(e, "2026-10-06", "PRESENT");
  await reg(e1, "2026-10-07", "PRESENT");
  await reg(e2, "2026-10-07", "ABSENT");

  for (const [metricId, value] of [["absenteeism-rate", "8"], ["post-coverage", "95"], ["time-to-fill", "30"]] as const) await setMetricTarget(hr, { metricId, value, effectiveFrom: "2026-01-01" });

  const survey = await db.survey.create({ data: { organizationId: t.org.id, title: "Working here", opensOn: day("2026-10-01"), closesOn: day("2026-10-15"), status: "CLOSED", invitedCount: 6, createdBy: "test", closedAt: day("2026-10-15") } });
  const q = await db.surveyQuestion.create({ data: { organizationId: t.org.id, surveyId: survey.id, position: 1, kind: "NPS", text: "Would you recommend working here?" } });
  for (const v of [10, 10, 10, 10, 8, 3]) {
    const r = await db.surveyResponse.create({ data: { surveyId: survey.id } });
    await db.surveyAnswer.create({ data: { responseId: r.id, questionId: q.id, value: v } });
  }

  // two real people: an HR administrator to mail, and a member of staff to own an alert
  const hrUser = await db.user.create({ data: { organizationId: t.org.id, email: `hr-${uid()}@a7.test`, name: "Hannah HR", role: "HR_ADMIN", passwordHash: "x" } });
  const staff = await db.user.create({ data: { organizationId: t.org.id, email: `fin-${uid()}@a7.test`, name: "Femi Finance", role: "FINANCE", passwordHash: "x" } });
  return { t, hr, analyst, hrUser, staff, e: { e1, e2, e3, e4 } };
}
const ROLES: Role[] = ["SUPER_ADMIN", "COMPANY_ADMIN", "HR_ADMIN", "HR_OFFICER", "OPERATIONS", "PAYROLL_ADMIN", "FINANCE", "AUDITOR", "SUPERVISOR", "EMPLOYEE", "CLIENT_APPROVER", "CLIENT_HR", "SALES_REP"];
const rowOf = (v: Awaited<ReturnType<typeof scorecard>>, id: string) => v.rows.find((r) => r.id === id)!;

describe("the scorecard for October", () => {
  it("shows the ten figures in their fixed order, with the previous month, the target and the status", async () => {
    const w = await world();
    const v = await scorecard(w.analyst, "2026-10", TODAY);
    expect(v.month).toBe("2026-10");
    expect(v.previousMonth).toBe("2026-09");
    expect(v.frozen).toBeNull();
    expect(v.rows.map((r) => r.id)).toEqual(["headcount", "turnover", "workforce-cost", "revenue", "time-to-fill", "cost-per-hire", "absenteeism-rate", "post-coverage", "hr-investment-share", "engagement"]);
    expect(rowOf(v, "headcount")).toMatchObject({ value: 5, previous: 4, target: null, targetStatus: "NO_TARGET", change: "CHANGED" });
    expect(rowOf(v, "workforce-cost")).toMatchObject({ value: 2000000, previous: 1500000 });
    expect(rowOf(v, "absenteeism-rate")).toMatchObject({ value: 10, previous: 20, target: 8, targetStatus: "MISSES", change: "BETTER" });
    expect(rowOf(v, "engagement")).toMatchObject({ value: 50, previous: null, target: null, restricted: false });
  });

  it("a figure with a target but no figure is unknown; a figure with no records says why and shows no number, never a zero", async () => {
    const w = await world();
    const v = await scorecard(w.analyst, "2026-10", TODAY);
    for (const id of ["time-to-fill", "post-coverage"]) {
      const r = rowOf(v, id);
      expect(r.value, id).toBeNull();
      expect(r.targetStatus, id).toBe("UNKNOWN");
      expect(r.notAvailable, id).toBeTruthy();
    }
    for (const id of ["revenue", "cost-per-hire", "hr-investment-share"]) {
      expect(rowOf(v, id).value, id).toBeNull();
      expect(rowOf(v, id).targetStatus, id).toBe("NO_TARGET");
    }
  });

  it("every figure is the page's own: the same number the Executive dashboard and Productivity pages show", async () => {
    const w = await world();
    const v = await scorecard(w.analyst, "2026-10", TODAY);
    const exec = await executiveDashboard(w.analyst, "2026-10");
    for (const id of ["headcount", "turnover", "workforce-cost", "revenue"] as const) {
      const c = exec.cards.find((x) => x.id === id)!;
      expect(rowOf(v, id).value, id).toBe(c.value);
      expect(rowOf(v, id).previous, id).toBe(c.previous);
    }
    const prod = await productivityReport(w.analyst, "2026-10", TODAY, { sickness: false });
    for (const id of ["absenteeism-rate", "post-coverage"] as const) {
      const c = prod.cards.find((x) => x.id === id)!;
      expect(rowOf(v, id).value, id).toBe(c.value);
    }
  });

  it("the engagement figure follows the survey's own rule: with fewer than five answers it is not shown", async () => {
    const w = await world();
    const s = await db.survey.findFirstOrThrow({ where: { organizationId: w.t.org.id } });
    const answers = await db.surveyResponse.findMany({ where: { surveyId: s.id }, take: 2 });
    await db.surveyResponse.deleteMany({ where: { id: { in: answers.map((a) => a.id) } } });
    const v = await scorecard(w.analyst, "2026-10", TODAY);
    expect(rowOf(v, "engagement").value).toBeNull();
    expect(rowOf(v, "engagement").notAvailable).toBeTruthy();
  });

  it("opens with analytics.view, exactly as the other analytics pages do: every role without it is refused", async () => {
    const t = await isolatedOrg();
    for (const r of ROLES) {
      if (can(r, "analytics.view")) await expect(scorecard(t.ctx(r), "2026-10", TODAY), r).resolves.toBeTruthy();
      else await expect(scorecard(t.ctx(r), "2026-10", TODAY), r).rejects.toThrow(/permission/);
    }
  });

  it("refuses a month that is not a month", async () => {
    const w = await world();
    for (const bad of ["2026-13", "October", "2026-1"]) await expect(scorecard(w.analyst, bad, TODAY), bad).rejects.toThrow(/isn't valid/);
  });

  it("reads no sickness record and names no person", async () => {
    const w = await world();
    const v = await scorecard(w.analyst, "2026-10", TODAY);
    const views = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "SENSITIVE_VIEW", newValue: { path: ["kind"], equals: "SICKNESS" } } });
    expect(views).toHaveLength(0);
    const text = JSON.stringify(v);
    for (const e of Object.values(w.e)) for (const s of [e.employeeNumber, e.firstName, e.id]) expect(text).not.toContain(s);
    expect(text).not.toContain("Zzperson");
  });

  it("one company never sees another's figures", async () => {
    const w = await world();
    const other = await isolatedOrg();
    const v = await scorecard(other.ctx("COMPANY_ADMIN"), "2026-10", TODAY);
    expect(rowOf(v, "headcount").value).toBe(0);
    for (const id of ["workforce-cost", "absenteeism-rate", "engagement"]) expect(rowOf(v, id).value, id).toBeNull();
    expect(rowOf(v, "absenteeism-rate").target).toBeNull();
    expect(w.t.org.id).not.toBe(other.org.id);
  });
});

describe("freezing a month", () => {
  it("is allowed only with the HR investment right: every other role is refused, including the ones that can open the scorecard", async () => {
    const w = await world();
    for (const r of ROLES) {
      const act = () => freezeScorecard(w.t.ctx(r, null, 9), "2026-10", TODAY);
      if (can(r, "hr.investment.manage")) continue; // those succeed once: tested below
      await expect(act(), r).rejects.toThrow(/permission/);
    }
    expect(await db.scorecardSnapshot.count({ where: { organizationId: w.t.org.id } })).toBe(0);
  });

  it("keeps the rows exactly as they were, with who and when, and shows them frozen to everyone from then on", async () => {
    const w = await world();
    const live = await scorecard(w.analyst, "2026-10", TODAY);
    await freezeScorecard(w.hr, "2026-10", TODAY);
    const snap = await db.scorecardSnapshot.findFirstOrThrow({ where: { organizationId: w.t.org.id, month: "2026-10" } });
    expect(snap.frozenBy).toBe(w.hr.name);
    expect(snap.frozenByUserId).toBe(w.hr.userId);
    const after = await scorecard(w.analyst, "2026-10", TODAY);
    expect(after.frozen).toMatchObject({ by: w.hr.name });
    expect(after.rows).toEqual(live.rows);
    expect((await frozenMonths(w.analyst)).map((m) => m.month)).toEqual(["2026-10"]);
  });

  it("a frozen month does not move when the records are corrected afterwards; an unfrozen month does", async () => {
    const w = await world();
    await freezeScorecard(w.hr, "2026-10", TODAY);
    await createEmployee(w.hr, { firstName: "Late", lastName: "Zzperson", employmentDate: "2026-10-20", categoryId: w.t.guardId } as never);
    await db.payrollRun.updateMany({ where: { organizationId: w.t.org.id, status: "APPROVED" }, data: { totalEmployerCost: "9999999.00" } });
    const frozen = await scorecard(w.analyst, "2026-10", TODAY);
    expect(rowOf(frozen, "headcount").value).toBe(5);
    expect(rowOf(frozen, "workforce-cost").value).toBe(2000000);
    const september = await scorecard(w.analyst, "2026-09", TODAY);
    expect(september.frozen).toBeNull();
    const octoberCosts = await executiveDashboard(w.analyst, "2026-10");
    expect(octoberCosts.cards.find((c) => c.id === "workforce-cost")!.value).toBe(9999999);
  });

  it("freezes a month once: a second freeze is refused and the stored figures are unchanged", async () => {
    const w = await world();
    await freezeScorecard(w.hr, "2026-10", TODAY);
    const before = await db.scorecardSnapshot.findFirstOrThrow({ where: { organizationId: w.t.org.id, month: "2026-10" } });
    await expect(freezeScorecard(w.analyst, "2026-10", TODAY)).rejects.toThrow(/already frozen/);
    const after = await db.scorecardSnapshot.findFirstOrThrow({ where: { organizationId: w.t.org.id, month: "2026-10" } });
    expect(after.data).toEqual(before.data);
    expect(after.frozenBy).toBe(before.frozenBy);
  });

  it("freezes a finished month only: the current month and a future month are refused", async () => {
    const w = await world();
    await expect(freezeScorecard(w.hr, "2026-11", TODAY)).rejects.toThrow(/after it has ended/);
    await expect(freezeScorecard(w.hr, "2027-01", TODAY)).rejects.toThrow(/after it has ended/);
    await expect(freezeScorecard(w.hr, "nonsense", TODAY)).rejects.toThrow(/isn't valid/);
  });

  it("records the freeze in the audit log with the month, never a figure", async () => {
    const w = await world();
    await freezeScorecard(w.hr, "2026-10", TODAY);
    const log = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "SCORECARD_FREEZE" } });
    expect(log).toHaveLength(1);
    expect(log[0].newValue).toEqual({ month: "2026-10", figures: 10 });
    expect(log[0].userId).toBe(w.hr.userId);
  });

  it("one company cannot see or be blocked by another's frozen month", async () => {
    const w = await world();
    await freezeScorecard(w.hr, "2026-10", TODAY);
    const other = await isolatedOrg();
    expect((await scorecard(other.ctx("COMPANY_ADMIN"), "2026-10", TODAY)).frozen).toBeNull();
    expect(await frozenMonths(other.ctx("COMPANY_ADMIN"))).toEqual([]);
  });

  it("a stored month that cannot be understood is refused, never guessed", async () => {
    const w = await world();
    await db.scorecardSnapshot.create({ data: { organizationId: w.t.org.id, month: "2026-08", data: { version: 99, rows: [] }, frozenBy: "x", frozenByUserId: "x" } });
    await expect(scorecard(w.analyst, "2026-08", TODAY)).rejects.toThrow(/cannot be read/);
  });
});

describe("raising alerts", () => {
  it("raises one alert for the one figure that misses its target, with its figure and target, and none for any other", async () => {
    const w = await world();
    const r = await raiseAlerts(w.analyst, "2026-10", TODAY);
    expect(r).toMatchObject({ month: "2026-10", raised: 1, missing: 1 });
    const alerts = await listAlerts(w.analyst, { today: TODAY });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ metricId: "absenteeism-rate", name: "Absenteeism rate", month: "2026-10", value: 10, target: 8, unit: "percent", status: "OPEN", ownerName: null, dueOn: null, overdue: false });
  });

  it("a figure that meets its target raises nothing, and a figure with no target never does, however bad", async () => {
    const w = await world();
    await setMetricTarget(w.hr, { metricId: "absenteeism-rate", value: "12", effectiveFrom: "2026-10-01" });
    expect((await raiseAlerts(w.analyst, "2026-10", TODAY)).raised).toBe(0);
    const noTarget = await isolatedOrg();
    expect((await raiseAlerts(noTarget.ctx("COMPANY_ADMIN"), "2026-10", TODAY)).raised).toBe(0);
  });

  it("is safe to repeat: a second check adds nothing, and a resolved alert is not raised again", async () => {
    const w = await world();
    await raiseAlerts(w.analyst, "2026-10", TODAY);
    expect((await raiseAlerts(w.analyst, "2026-10", TODAY)).raised).toBe(0);
    const [a] = await listAlerts(w.analyst, { today: TODAY });
    await updateAlert(w.hr, a.id, { status: "RESOLVED", note: "Rota changed" });
    expect((await raiseAlerts(w.analyst, "2026-10", TODAY)).raised).toBe(0);
    const all = await listAlerts(w.analyst, { today: TODAY });
    expect(all).toHaveLength(1);
    expect(all[0].status).toBe("RESOLVED");
  });

  it("a frozen month is judged on its frozen figures", async () => {
    const w = await world();
    await freezeScorecard(w.hr, "2026-10", TODAY);
    for (const e of [w.e.e1, w.e.e2, w.e.e3]) await db.workRegister.updateMany({ where: { employeeId: e.id, attendanceStatus: "ABSENT" }, data: { attendanceStatus: "PRESENT" } });
    expect((await raiseAlerts(w.analyst, "2026-10", TODAY)).raised).toBe(1);
  });

  it("opens with analytics.view only", async () => {
    const t = await isolatedOrg();
    for (const r of ROLES) {
      if (can(r, "analytics.view")) await expect(raiseAlerts(t.ctx(r), "2026-10", TODAY), r).resolves.toBeTruthy();
      else await expect(raiseAlerts(t.ctx(r), "2026-10", TODAY), r).rejects.toThrow(/permission/);
    }
  });

  it("writes the raising to the audit log with the figure and month, never the numbers", async () => {
    const w = await world();
    await raiseAlerts(w.analyst, "2026-10", TODAY);
    const log = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "ANALYTICS_ALERT_RAISE" } });
    expect(log).toHaveLength(1);
    expect(log[0].newValue).toEqual({ metricId: "absenteeism-rate", month: "2026-10" });
  });
});

describe("following an alert up", () => {
  async function withAlert() {
    const w = await world();
    await raiseAlerts(w.analyst, "2026-10", TODAY);
    const [alert] = await listAlerts(w.analyst, { today: TODAY });
    return { w, alert };
  }

  it("gives an alert an owner, a due day, a status and a note, and shows it overdue once the day has passed", async () => {
    const { w, alert } = await withAlert();
    await updateAlert(w.hr, alert.id, { ownerUserId: w.staff.id, dueOn: "2026-11-10", status: "IN_PROGRESS", note: "Reviewing rota cover" });
    const [a] = await listAlerts(w.analyst, { today: "2026-11-09" });
    expect(a).toMatchObject({ ownerUserId: w.staff.id, ownerName: "Femi Finance", dueOn: "2026-11-10", status: "IN_PROGRESS", note: "Reviewing rota cover", overdue: false });
    expect((await listAlerts(w.analyst, { today: "2026-11-11" }))[0].overdue).toBe(true);
  });

  it("only people who may manage targets can follow an alert up: every other role is refused, including those who can see it", async () => {
    const { w, alert } = await withAlert();
    for (const r of ROLES) {
      if (can(r, "metric.target.manage")) continue;
      await expect(updateAlert(w.t.ctx(r, null, 11), alert.id, { status: "IN_PROGRESS" }), r).rejects.toThrow(/permission/);
    }
    expect((await listAlerts(w.analyst, { today: TODAY }))[0].status).toBe("OPEN");
  });

  it("needs a note to resolve or dismiss, and a closed alert can only be reopened", async () => {
    const { w, alert } = await withAlert();
    await expect(updateAlert(w.hr, alert.id, { status: "RESOLVED" })).rejects.toThrow(/note/);
    await expect(updateAlert(w.hr, alert.id, { status: "DISMISSED", note: "   " })).rejects.toThrow(/note/);
    await updateAlert(w.hr, alert.id, { status: "DISMISSED", note: "Target was wrong" });
    await expect(updateAlert(w.hr, alert.id, { status: "RESOLVED", note: "x" })).rejects.toThrow(/cannot be changed/);
    await expect(updateAlert(w.hr, alert.id, { note: "edit" })).rejects.toThrow(/Reopen it first/);
    await expect(updateAlert(w.hr, alert.id, { dueOn: "2026-12-01" })).rejects.toThrow(/Reopen it first/);
    await updateAlert(w.hr, alert.id, { status: "OPEN" });
    expect((await listAlerts(w.analyst, { today: TODAY }))[0].status).toBe("OPEN");
  });

  it("refuses an owner who is not active staff of this company, a due day that is not a date, and a note that is too long", async () => {
    const { w, alert } = await withAlert();
    const other = await isolatedOrg();
    const stranger = await db.user.create({ data: { organizationId: other.org.id, email: `s-${uid()}@a7.test`, name: "Stranger", role: "FINANCE", passwordHash: "x" } });
    const employee = await db.user.create({ data: { organizationId: w.t.org.id, email: `e-${uid()}@a7.test`, name: "Self Service", role: "EMPLOYEE", passwordHash: "x" } });
    const gone = await db.user.create({ data: { organizationId: w.t.org.id, email: `g-${uid()}@a7.test`, name: "Left Co", role: "FINANCE", passwordHash: "x", active: false } });
    for (const id of [stranger.id, employee.id, gone.id, "nobody"]) await expect(updateAlert(w.hr, alert.id, { ownerUserId: id }), id).rejects.toThrow(/active member of staff/);
    await expect(updateAlert(w.hr, alert.id, { dueOn: "2026-02-30" })).rejects.toThrow(/real date/);
    await expect(updateAlert(w.hr, alert.id, { dueOn: "soon" })).rejects.toThrow();
    await expect(updateAlert(w.hr, alert.id, { note: "x".repeat(301) })).rejects.toThrow(/300/);
    await expect(updateAlert(w.hr, alert.id, { note: "x".repeat(300) })).resolves.toBeTruthy();
  });

  it("offers staff as owners, never employees or client users", async () => {
    const { w } = await withAlert();
    await db.user.create({ data: { organizationId: w.t.org.id, email: `e-${uid()}@a7.test`, name: "Self Service", role: "EMPLOYEE", passwordHash: "x" } });
    const opts = await alertOwnerOptions(w.hr);
    expect(opts.map((o) => o.label).some((l) => l.includes("Femi Finance"))).toBe(true);
    expect(opts.map((o) => o.label).some((l) => l.includes("Self Service"))).toBe(false);
    await expect(alertOwnerOptions(w.t.ctx("FINANCE"))).rejects.toThrow(/permission/);
  });

  it("the audit log keeps ids, the figure, the month and the status, never the note", async () => {
    const { w, alert } = await withAlert();
    await updateAlert(w.hr, alert.id, { ownerUserId: w.staff.id, status: "IN_PROGRESS", note: "SECRETNOTE-XYZ" });
    const log = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "ANALYTICS_ALERT_UPDATE" } });
    expect(log).toHaveLength(1);
    expect(JSON.stringify(log[0])).not.toContain("SECRETNOTE-XYZ");
    expect(log[0].newValue).toMatchObject({ metricId: "absenteeism-rate", month: "2026-10", status: "IN_PROGRESS", ownerUserId: w.staff.id });
    expect(log[0].oldValue).toMatchObject({ status: "OPEN" });
  });

  it("one company cannot read or change another's alerts", async () => {
    const { w, alert } = await withAlert();
    const other = await isolatedOrg();
    expect(await listAlerts(other.ctx("COMPANY_ADMIN"), { today: TODAY })).toEqual([]);
    await expect(updateAlert(other.ctx("HR_ADMIN"), alert.id, { status: "IN_PROGRESS" })).rejects.toThrow(/not found/i);
    expect((await listAlerts(w.analyst, { today: TODAY }))[0].status).toBe("OPEN");
  });

  it("lists one month or all of them, newest first, and refuses a bad month", async () => {
    const { w } = await withAlert();
    await db.analyticsAlert.create({ data: { organizationId: w.t.org.id, metricId: "post-coverage", month: "2026-09", unit: "percent", value: 80, target: 95 } });
    expect((await listAlerts(w.analyst, { today: TODAY })).map((a) => a.month)).toEqual(["2026-10", "2026-09"]);
    expect((await listAlerts(w.analyst, { month: "2026-09", today: TODAY })).map((a) => a.metricId)).toEqual(["post-coverage"]);
    await expect(listAlerts(w.analyst, { month: "bad" })).rejects.toThrow(/isn't valid/);
  });
});

describe("the monthly email", () => {
  async function withRecipients() {
    const w = await world();
    await db.hrPolicy.upsert({ where: { organizationId: w.t.org.id }, create: { organizationId: w.t.org.id, reminderExtraEmails: ["Extra@A7.test"] }, update: { reminderExtraEmails: ["Extra@A7.test"] } });
    return w;
  }

  it("checks last month, raises the alert and mails the HR administrators and the extra addresses once, naming the figure and target and no person", async () => {
    const w = await withRecipients();
    const r = await runAlertsForOrg(w.t.org.id, { now: NOW });
    expect(r).toMatchObject({ month: "2026-10", raised: 1, sent: 2, failed: [] });
    expect(mail.sent.map((m) => m.to).sort()).toEqual([w.hrUser.email.toLowerCase(), "extra@a7.test"].sort());
    const m = mail.sent[0];
    expect(m.subject).toBe(`${w.t.org.name}: 1 HR figure missed its target in 2026-10`);
    expect(m.text).toContain("Absenteeism rate: 10.0% against a target of 8.0%");
    for (const s of ["Zzperson", "Emp1", "Hannah HR", "Femi Finance"]) {
      expect(m.text, s).not.toContain(s);
      expect(m.html, s).not.toContain(s);
    }
    expect((await db.analyticsAlert.findFirstOrThrow({ where: { organizationId: w.t.org.id } })).emailedAt).not.toBeNull();
    const log = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "ANALYTICS_ALERT_EMAIL" } });
    expect(log).toHaveLength(1);
    expect(JSON.stringify(log[0].newValue)).not.toContain("a7.test");
  });

  it("mails each alert once: running the job again sends nothing", async () => {
    const w = await withRecipients();
    await runAlertsForOrg(w.t.org.id, { now: NOW });
    mail.sent.length = 0;
    const again = await runAlertsForOrg(w.t.org.id, { now: NOW });
    expect(again.sent).toBe(0);
    expect(again.skipped).toMatch(/No alert is waiting/);
    expect(mail.sent).toHaveLength(0);
  });

  it("never mails an alert that is resolved or dismissed, and never an empty email", async () => {
    const w = await withRecipients();
    await raiseAlerts(alertsSystemCtx(w.t.org.id), "2026-10", TODAY);
    const [a] = await listAlerts(w.analyst, { today: TODAY });
    await updateAlert(w.hr, a.id, { status: "DISMISSED", note: "Not relevant this month" });
    const r = await runAlertsForOrg(w.t.org.id, { now: NOW });
    expect(r.sent).toBe(0);
    expect(mail.sent).toHaveLength(0);
  });

  it("raises the alerts but sends nothing when reminder emails are switched off in the HR policy", async () => {
    const w = await withRecipients();
    await db.hrPolicy.update({ where: { organizationId: w.t.org.id }, data: { reminderEmailsEnabled: false } });
    const r = await runAlertsForOrg(w.t.org.id, { now: NOW });
    expect(r.raised).toBe(1);
    expect(r.sent).toBe(0);
    expect(r.skipped).toMatch(/switched off/);
    expect((await db.analyticsAlert.findFirstOrThrow({ where: { organizationId: w.t.org.id } })).emailedAt).toBeNull();
  });

  it("says so, and keeps the alert unmailed, when there is nobody to send it to", async () => {
    const t = await isolatedOrg();
    await db.hrPolicy.upsert({ where: { organizationId: t.org.id }, create: { organizationId: t.org.id }, update: { reminderExtraEmails: [] } });
    await db.metricTarget.create({ data: { organizationId: t.org.id, metricId: "absenteeism-rate", value: 0, effectiveFrom: day("2026-01-01"), setBy: "t", setByUserId: "t" } });
    const client = await db.client.create({ data: { organizationId: t.org.id, code: `C${uid()}${uid()}`, name: `Client ${uid()}` } });
    const con = await db.contract.create({ data: { organizationId: t.org.id, clientId: client.id, contractNumber: `K-${uid()}${uid()}`, name: "G", startDate: day("2026-01-01") } });
    const beat = await db.beat.create({ data: { organizationId: t.org.id, clientId: client.id, contractId: con.id, code: `B${uid()}${uid()}`, name: `S ${uid()}` } });
    const e = await createEmployee(t.ctx("HR_ADMIN"), { firstName: "Solo", lastName: "Zzperson", employmentDate: "2020-01-01", categoryId: t.guardId } as never);
    await db.workRegister.create({ data: { organizationId: t.org.id, date: day("2026-10-07"), employeeId: e.id, clientId: client.id, contractId: con.id, beatId: beat.id, categoryId: t.guardId, attendanceStatus: "ABSENT", recordedBy: "test" } as never });
    const r = await runAlertsForOrg(t.org.id, { now: NOW });
    expect(r.raised).toBe(1);
    expect(r.skipped).toMatch(/nobody to send it to/);
    expect(mail.sent).toHaveLength(0);
  });

  it("marks an alert mailed only when someone received it: a failed send is tried again next time", async () => {
    const w = await withRecipients();
    mail.failFor.add(w.hrUser.email.toLowerCase());
    mail.failFor.add("extra@a7.test");
    const first = await runAlertsForOrg(w.t.org.id, { now: NOW });
    expect(first.sent).toBe(0);
    expect(first.failed).toHaveLength(2);
    expect((await db.analyticsAlert.findFirstOrThrow({ where: { organizationId: w.t.org.id } })).emailedAt).toBeNull();
    mail.failFor.clear();
    const second = await runAlertsForOrg(w.t.org.id, { now: NOW });
    expect(second.sent).toBe(2);
  });

  it("reads the figures as a read-only system user (an auditor): it can open the analytics and holds no right to change anything", async () => {
    const sys = alertsSystemCtx("any");
    expect(sys.role).toBe("AUDITOR");
    expect(can(sys.role, "analytics.view")).toBe(true);
    for (const p of ["hr.investment.manage", "metric.target.manage", "payroll.approve", "employee.manage", "survey.manage"] as const) expect(can(sys.role, p), p).toBe(false);
  });
});
