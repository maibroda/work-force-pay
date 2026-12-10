import { describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { addDays, iso } from "@/lib/dates";
import type { Ctx } from "@/lib/auth/context";
import { createEmployee } from "@/server/services/employees";
import { todayUtc } from "@/server/services/hr-policy";
import { actionOwnerOptions, addAction, addQuestion, closeSurvey, createSurvey, listActions, mySurveys, openSurvey, purgeExpired, results, submitAsEmployee, updateAction } from "@/server/services/survey";
import { isolatedOrg, uid } from "../helpers";

/**
 * HR analytics, PIECE A2 (the founder's choices of 2026-12-03): the 0 to 10 eNPS question, two more breakdowns for survey results (state of residence and deployed client site, still ONE per
 * survey), and the action tracker. All people, states and sites are invented. The anonymity rules do not change: nothing below five answers, a group needs ten invited and five answers,
 * smaller groups are combined, and a survey has one breakdown only.
 *
 * 30 people answer the eNPS question. By state: Lagos 15 (9 promoters, 3 passives, 3 detractors: eNPS 40), Ogun 7 (all promoters), Kano 5 (all detractors), 3 with no state (passives).
 * By site: Alpha Site 12 (all Lagos: 9 promoters, 3 passives: eNPS 75), Bravo Site 6, and 12 with no site. Overall 16 promoters, 6 passives, 8 detractors: eNPS 27.
 */
const today = () => iso(todayUtc());
const week = () => iso(addDays(todayUtc(), 7));

async function login(orgId: string, role: Ctx["role"], employeeId: string | null = null): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${role.toLowerCase()}-${uid()}@a2.test`.toLowerCase(), name: `${role} ${uid()}`, role, passwordHash: "x", employeeId } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId };
}

async function world() {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN");
  const alpha = await db.client.create({ data: { organizationId: t.org.id, code: `A${uid()}`, name: "Alpha Site" } });
  const bravo = await db.client.create({ data: { organizationId: t.org.id, code: `B${uid()}`, name: "Bravo Site" } });
  type Row = { state: string | null; site: string | null; nps: number };
  const rows: Row[] = [];
  const lagosNps = [...Array(9).fill(10), ...Array(3).fill(8), ...Array(3).fill(2)];
  lagosNps.forEach((nps, i) => rows.push({ state: "Lagos", site: i < 12 ? alpha.id : bravo.id, nps }));
  for (let i = 0; i < 7; i++) rows.push({ state: "Ogun", site: i < 3 ? bravo.id : null, nps: 10 });
  for (let i = 0; i < 5; i++) rows.push({ state: "Kano", site: null, nps: 0 });
  for (let i = 0; i < 3; i++) rows.push({ state: null, site: null, nps: 7 });
  const people: Array<{ ctx: Ctx; nps: number; employeeId: string }> = [];
  for (const r of rows) {
    const e = await createEmployee(hr, { firstName: "A2", lastName: `P${people.length}`, employmentDate: "2022-01-05", categoryId: t.guardId, departmentId: t.deptId } as never);
    await db.employee.update({ where: { id: e.id }, data: { stateOfResidence: r.state, currentClientId: r.site } });
    people.push({ ctx: await login(t.org.id, "EMPLOYEE", e.id), nps: r.nps, employeeId: e.id });
  }
  return { t, hr, people, alpha, bravo };
}
type W = Awaited<ReturnType<typeof world>>;

async function run(w: W, breakdownBy: "ROLE" | "DEPARTMENT" | "STATE" | "SITE", close = true) {
  const s = await createSurvey(w.hr, { title: "Working here", opensOn: today(), closesOn: week(), breakdownBy } as never);
  const q = await addQuestion(w.hr, s.id, { kind: "NPS", text: "How likely are you to recommend working here to a friend?" });
  await openSurvey(w.hr, s.id);
  for (const p of w.people) await submitAsEmployee(p.ctx, s.id, [{ questionId: q.id, value: p.nps }]);
  if (close) await closeSurvey(w.hr, s.id);
  return { s, q };
}

describe("choosing the breakdown", () => {
  it("accepts role, department, state or site, one only, and refuses anything else", async () => {
    const t = await isolatedOrg();
    const hr = t.ctx("HR_ADMIN");
    const base = { title: "A survey", opensOn: today(), closesOn: today() };
    for (const by of ["ROLE", "DEPARTMENT", "STATE", "SITE"]) expect((await createSurvey(hr, { ...base, breakdownBy: by } as never)).breakdownBy).toBe(by);
    for (const bad of ["BOTH", "STATE_AND_SITE", "BRANCH"]) await expect(createSurvey(hr, { ...base, breakdownBy: bad } as never), bad).rejects.toThrow();
  });
});

describe("the 0 to 10 question", () => {
  it("is added to a draft survey like any other question, by people who may manage surveys", async () => {
    const t = await isolatedOrg();
    const hr = t.ctx("HR_ADMIN");
    const s = await createSurvey(hr, { title: "A survey", opensOn: today(), closesOn: week() } as never);
    expect((await addQuestion(hr, s.id, { kind: "NPS", text: "Would you recommend working here?" })).kind).toBe("NPS");
    await expect(addQuestion(t.ctx("FINANCE"), s.id, { kind: "NPS", text: "Would you recommend working here?" })).rejects.toThrow(/permission/);
  });

  it("takes a whole number from 0 to 10 and nothing else, while a 1 to 5 statement still takes 1 to 5 only", async () => {
    const w = await world();
    const s = await createSurvey(w.hr, { title: "Validation", opensOn: today(), closesOn: week() } as never);
    const nps = await addQuestion(w.hr, s.id, { kind: "NPS", text: "Would you recommend working here?" });
    const scale = await addQuestion(w.hr, s.id, { kind: "SCALE", text: "I feel safe at my site" });
    await openSurvey(w.hr, s.id);
    const me = w.people[0].ctx;
    for (const bad of [11, -1, 4.5]) await expect(submitAsEmployee(me, s.id, [{ questionId: nps.id, value: bad }]), `nps ${bad}`).rejects.toThrow(/0 to 10/);
    await expect(submitAsEmployee(me, s.id, [{ questionId: scale.id, value: 0 }])).rejects.toThrow(/1 to 5/);
    await expect(submitAsEmployee(me, s.id, [{ questionId: scale.id, value: 4 }, { questionId: nps.id, value: 0 }])).resolves.toBeTruthy(); // 0 is a valid score
  });
});

describe("the eNPS in the results", () => {
  it("is % promoters minus % detractors over every answer: 16 promoters, 6 passives and 8 detractors of 30 give 27", async () => {
    const w = await world();
    const { s } = await run(w, "STATE");
    const q = (await results(w.hr, s.id)).questions[0];
    expect(q.kind).toBe("NPS");
    expect(q.nps).toMatchObject({ shown: true, count: 30, promoters: 16, passives: 6, detractors: 8, enps: 27 });
    expect(q.summary).toBeNull(); // an eNPS question has no 1 to 5 average
  });

  it("shows nothing below five answers", async () => {
    const w = await world();
    const s = await createSurvey(w.hr, { title: "Tiny", opensOn: today(), closesOn: week(), breakdownBy: "STATE" } as never);
    const q = await addQuestion(w.hr, s.id, { kind: "NPS", text: "Would you recommend working here?" });
    await openSurvey(w.hr, s.id);
    for (const p of w.people.slice(0, 4)) await submitAsEmployee(p.ctx, s.id, [{ questionId: q.id, value: 10 }]);
    await closeSurvey(w.hr, s.id);
    const x = (await results(w.hr, s.id)).questions[0];
    expect(x.nps).toMatchObject({ shown: false, count: null, enps: null, promoters: null });
    expect(x.byState).toBeNull();
  });
});

describe("breaking the results down by state", () => {
  it("shows a state only when ten or more were invited there and five answered, and combines the rest: Lagos on its own, Ogun and Kano and those with no state together", async () => {
    const w = await world();
    const { s } = await run(w, "STATE");
    const r = await results(w.hr, s.id);
    expect(r.breakdownBy).toBe("STATE");
    const q = r.questions[0];
    expect(q.byState!.shown.map((g) => [g.label, g.invited, g.nps!.enps])).toEqual([["Lagos", 15, 40]]);
    expect(q.byState!.other).toMatchObject({ invited: 15, shown: true });
    expect(q.byState!.other!.nps).toMatchObject({ promoters: 7, passives: 3, detractors: 5, enps: 13 }); // (7 - 5) / 15 = 13.3
    // a state that is not shown on its own is never named
    expect(JSON.stringify(r)).not.toMatch(/Ogun|Kano/);
  });

  it("is the only breakdown a state survey shows: no role, department or site figures, and none of their names", async () => {
    const w = await world();
    const { s } = await run(w, "STATE");
    const r = await results(w.hr, s.id);
    const q = r.questions[0];
    expect([q.byRole, q.byDepartment, q.bySite]).toEqual([null, null, null]);
    expect(JSON.stringify(r)).not.toMatch(/Alpha Site|Bravo Site|Security Guard|Operations/);
  });

  it("stores on an answer only the state, and only for a state with ten or more invited", async () => {
    const w = await world();
    const { s } = await run(w, "STATE");
    const rows = await db.surveyResponse.findMany({ where: { surveyId: s.id } });
    expect(rows).toHaveLength(30);
    expect(rows.filter((r) => r.stateCode === "Lagos")).toHaveLength(15);
    expect(rows.filter((r) => r.stateCode !== null)).toHaveLength(15); // Ogun (7) and Kano (5) are below ten invited, so nothing is stored
    expect(rows.every((r) => r.siteId === null && r.categoryId === null && r.departmentId === null)).toBe(true);
  });
});

describe("breaking the results down by deployed site", () => {
  it("shows the site with ten or more invited on its own and combines the rest", async () => {
    const w = await world();
    const { s } = await run(w, "SITE");
    const r = await results(w.hr, s.id);
    expect(r.breakdownBy).toBe("SITE");
    const q = r.questions[0];
    expect(q.bySite!.shown.map((g) => [g.label, g.invited, g.nps!.enps])).toEqual([["Alpha Site", 12, 75]]);
    expect(q.bySite!.other).toMatchObject({ invited: 18, shown: true });
    expect(q.bySite!.other!.nps).toMatchObject({ promoters: 7, passives: 3, detractors: 8, enps: -6 }); // -1 / 18 = -5.6, rounded half up
    expect([q.byRole, q.byDepartment, q.byState]).toEqual([null, null, null]);
    expect(JSON.stringify(r)).not.toMatch(/Bravo Site|Lagos|Ogun|Kano/);
  });

  it("stores on an answer only the site, and only for a site with ten or more invited", async () => {
    const w = await world();
    const { s } = await run(w, "SITE");
    const rows = await db.surveyResponse.findMany({ where: { surveyId: s.id } });
    expect(rows.filter((r) => r.siteId === w.alpha.id)).toHaveLength(12);
    expect(rows.filter((r) => r.siteId !== null)).toHaveLength(12); // Bravo Site has 6 invited
    expect(rows.every((r) => r.stateCode === null && r.categoryId === null && r.departmentId === null)).toBe(true);
  });
});

describe("a role survey with an eNPS question", () => {
  it("gives the eNPS overall and by role, and no state or site figures", async () => {
    const w = await world();
    const { s } = await run(w, "ROLE");
    const q = (await results(w.hr, s.id)).questions[0];
    expect(q.nps).toMatchObject({ enps: 27, count: 30 });
    expect(q.byRole!.shown[0].nps).toMatchObject({ enps: 27 });
    expect([q.byDepartment, q.byState, q.bySite]).toEqual([null, null, null]);
  });
});

describe("the state and site are those when the survey was opened", () => {
  it("are kept on the invitation, so a move afterwards changes nothing in the results", async () => {
    const w = await world();
    const s = await createSurvey(w.hr, { title: "Snapshot", opensOn: today(), closesOn: week(), breakdownBy: "STATE" } as never);
    const q = await addQuestion(w.hr, s.id, { kind: "NPS", text: "Would you recommend working here?" });
    await openSurvey(w.hr, s.id);
    // everyone moves to Abuja after the invitations went out
    await db.employee.updateMany({ where: { organizationId: w.t.org.id }, data: { stateOfResidence: "Abuja", currentClientId: null } });
    for (const p of w.people) await submitAsEmployee(p.ctx, s.id, [{ questionId: q.id, value: p.nps }]);
    await closeSurvey(w.hr, s.id);
    const r = await results(w.hr, s.id);
    expect(r.questions[0].byState!.shown.map((g) => g.label)).toEqual(["Lagos"]);
    expect(JSON.stringify(r)).not.toMatch(/Abuja/);
    const codes = await db.surveyAccessCode.findMany({ where: { surveyId: s.id } });
    expect(codes.filter((c) => c.stateCode === "Lagos")).toHaveLength(15);
    expect(codes.filter((c) => c.siteId === w.alpha.id)).toHaveLength(12);
  });
});

describe("after the retention period", () => {
  it("the kept anonymised result still holds the eNPS and only the chosen breakdown", async () => {
    const w = await world();
    const { s } = await run(w, "STATE");
    await db.survey.update({ where: { id: s.id }, data: { closedAt: addDays(todayUtc(), -800) } });
    await purgeExpired(w.hr);
    const kept = await results(w.hr, s.id);
    expect(kept.purged).toBe(true);
    const q = kept.questions[0];
    expect(q.nps).toMatchObject({ enps: 27, count: 30 });
    expect(q.byState!.shown.map((g) => g.label)).toEqual(["Lagos"]);
    expect([q.byRole, q.byDepartment, q.bySite]).toEqual([null, null, null]);
    expect(JSON.stringify(kept)).not.toMatch(/Ogun|Kano|Alpha Site|Bravo Site/);
  });
});

describe("the action tracker", () => {
  async function tracker() {
    const w = await world();
    const { s } = await run(w, "STATE");
    const owner = await login(w.t.org.id, "HR_OFFICER");
    return { w, s, owner };
  }

  it("records an action with an owner and a due day, planned to begin with, for people who may manage surveys", async () => {
    const { w, s, owner } = await tracker();
    const a = await addAction(w.hr, s.id, { title: "Review the rota at Alpha Site", ownerUserId: owner.userId, dueOn: week() });
    expect(a).toMatchObject({ title: "Review the rota at Alpha Site", status: "PLANNED", ownerUserId: owner.userId, ownerName: owner.name });
    expect((await listActions(w.hr, s.id)).map((x) => x.id)).toEqual([a.id]);
  });

  it("refuses everyone who may not manage surveys, for reading and for writing", async () => {
    const { w, s, owner } = await tracker();
    const a = await addAction(w.hr, s.id, { title: "Review the rota", ownerUserId: owner.userId, dueOn: week() });
    for (const role of ["COMPANY_ADMIN", "FINANCE", "AUDITOR", "PAYROLL_ADMIN", "EMPLOYEE"] as const) {
      const ctx = w.t.ctx(role);
      await expect(addAction(ctx, s.id, { title: "Review the rota", ownerUserId: owner.userId, dueOn: week() }), `add ${role}`).rejects.toThrow(/permission/);
      await expect(listActions(ctx, s.id), `list ${role}`).rejects.toThrow(/permission/);
      await expect(updateAction(ctx, a.id, { status: "IN_PROGRESS" }), `update ${role}`).rejects.toThrow(/permission/);
    }
  });

  it("needs a title, a real owner in the same company and a real due day", async () => {
    const { w, s, owner } = await tracker();
    const other = await isolatedOrg();
    const stranger = await login(other.org.id, "HR_OFFICER");
    await expect(addAction(w.hr, s.id, { title: "ab", ownerUserId: owner.userId, dueOn: week() })).rejects.toThrow();
    await expect(addAction(w.hr, s.id, { title: "Review the rota", ownerUserId: "nobody", dueOn: week() })).rejects.toThrow(/owner/i);
    await expect(addAction(w.hr, s.id, { title: "Review the rota", ownerUserId: stranger.userId, dueOn: week() })).rejects.toThrow(/owner/i);
    await expect(addAction(w.hr, s.id, { title: "Review the rota", ownerUserId: owner.userId, dueOn: "soon" })).rejects.toThrow();
  });

  it("asks for a written outcome before an action is marked done or dropped, and keeps it", async () => {
    const { w, s, owner } = await tracker();
    const a = await addAction(w.hr, s.id, { title: "Review the rota", ownerUserId: owner.userId, dueOn: week() });
    expect((await updateAction(w.hr, a.id, { status: "IN_PROGRESS" })).status).toBe("IN_PROGRESS");
    await expect(updateAction(w.hr, a.id, { status: "DONE" })).rejects.toThrow(/outcome/i);
    await expect(updateAction(w.hr, a.id, { status: "DROPPED", outcome: "  " })).rejects.toThrow(/outcome/i);
    const done = await updateAction(w.hr, a.id, { status: "DONE", outcome: "Rota changed from March" });
    expect(done).toMatchObject({ status: "DONE", outcome: "Rota changed from March" });
  });

  it("flags an action as overdue when its day has passed and it is not done or dropped", async () => {
    const { w, s, owner } = await tracker();
    const late = await addAction(w.hr, s.id, { title: "Late action", ownerUserId: owner.userId, dueOn: iso(addDays(todayUtc(), -3)) });
    const fine = await addAction(w.hr, s.id, { title: "Future action", ownerUserId: owner.userId, dueOn: week() });
    const closed = await addAction(w.hr, s.id, { title: "Closed action", ownerUserId: owner.userId, dueOn: iso(addDays(todayUtc(), -3)) });
    await updateAction(w.hr, closed.id, { status: "DONE", outcome: "Finished" });
    const by = new Map((await listActions(w.hr, s.id)).map((x) => [x.id, x.overdue]));
    expect([by.get(late.id), by.get(fine.id), by.get(closed.id)]).toEqual([true, false, false]);
  });

  it("is audited with ids and the status, never the title, the outcome or the owner's name", async () => {
    const { w, s, owner } = await tracker();
    const a = await addAction(w.hr, s.id, { title: "Secret-looking title", ownerUserId: owner.userId, dueOn: week() });
    await updateAction(w.hr, a.id, { status: "DONE", outcome: "Secret-looking outcome" });
    const log = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, entityId: a.id } });
    expect(log.map((l) => l.action).sort()).toEqual(["SURVEY_ACTION_CREATE", "SURVEY_ACTION_UPDATE"]);
    const text = JSON.stringify(log);
    expect(text).not.toMatch(/Secret-looking|HR_OFFICER/);
    expect(text).toContain(s.id);
  });

  it("is never shown to employees, and never touches an answer", async () => {
    const { w, s, owner } = await tracker();
    await addAction(w.hr, s.id, { title: "Action nobody outside HR sees", ownerUserId: owner.userId, dueOn: week() });
    const mine = await mySurveys(w.people[0].ctx);
    expect(JSON.stringify(mine)).not.toMatch(/Action nobody outside HR sees/);
    const cols = Object.keys((await db.surveyAction.findFirstOrThrow({ where: { surveyId: s.id } })) as object);
    expect(cols.filter((c) => /answer|response|comment|employee/i.test(c))).toEqual([]);
  });

  it("offers as owners only active staff users of the company, never an employee using self-service, someone from another company or a deactivated user", async () => {
    const { w, owner } = await tracker();
    const gone = await login(w.t.org.id, "HR_OFFICER");
    await db.user.update({ where: { id: gone.userId }, data: { active: false } });
    const other = await isolatedOrg();
    const stranger = await login(other.org.id, "HR_OFFICER");
    const ids = (await actionOwnerOptions(w.hr)).map((o) => o.value);
    expect(ids).toContain(owner.userId);
    expect(ids).not.toContain(gone.userId);
    expect(ids).not.toContain(stranger.userId);
    for (const p of w.people.slice(0, 3)) expect(ids).not.toContain(p.ctx.userId); // employees using self-service
    await expect(actionOwnerOptions(w.t.ctx("FINANCE"))).rejects.toThrow(/permission/);
  });

  it("belongs to one company: another company cannot list or change it", async () => {
    const { w, s, owner } = await tracker();
    const a = await addAction(w.hr, s.id, { title: "Review the rota", ownerUserId: owner.userId, dueOn: week() });
    const other = await isolatedOrg();
    await expect(listActions(other.ctx("HR_ADMIN"), s.id)).rejects.toThrow(/not found/i);
    await expect(updateAction(other.ctx("HR_ADMIN"), a.id, { status: "IN_PROGRESS" })).rejects.toThrow(/not found/i);
    await expect(addAction(other.ctx("HR_ADMIN"), s.id, { title: "Review the rota", ownerUserId: owner.userId, dueOn: week() })).rejects.toThrow(/not found/i);
  });
});

/**
 * The order the database returns the invited people in must never change what a survey shows. A real CI run once showed "No group" (12 invited) carrying the combined figures of two smaller
 * groups, and the site that should have been shown missing, because the invited people came back in a different order. These tests make the database return them in three orders.
 */
describe("the result does not depend on the order the database returns the invited people in", () => {
  type Code = { siteId: string | null };
  const orders: Array<[string, (codes: Code[]) => Code[]]> = [
    ["as stored", (c) => c],
    ["reversed", (c) => [...c].reverse()],
    ["people with no site first", (c) => [...c].sort((a, b) => Number(a.siteId !== null) - Number(b.siteId !== null))],
  ];
  async function resultsInOrder(w: W, id: string, order: (codes: Code[]) => Code[]) {
    const real = db.surveyAccessCode.findMany.bind(db.surveyAccessCode) as (args: unknown) => Promise<Code[]>;
    const spy = vi.spyOn(db.surveyAccessCode, "findMany").mockImplementation(((args: unknown) => real(args).then(order)) as never);
    try {
      return await results(w.hr, id);
    } finally {
      spy.mockRestore();
    }
  }

  it("shows Alpha Site alone and combines Bravo Site and the people with no site, in every order", async () => {
    const w = await world();
    const { s } = await run(w, "SITE");
    const seen: string[] = [];
    for (const [name, order] of orders) {
      const q = (await resultsInOrder(w, s.id, order)).questions[0];
      expect(q.bySite!.shown.map((g) => [g.label, g.invited, g.nps!.enps]), name).toEqual([["Alpha Site", 12, 75]]);
      expect(q.bySite!.other, name).toMatchObject({ invited: 18, shown: true });
      seen.push(JSON.stringify(q.bySite));
    }
    expect(new Set(seen).size).toBe(1); // the three orders give the same figures, byte for byte
  }, 240_000);

  it("never shows a group of four on its own, names it or counts it alone, in any order", async () => {
    const w = await world();
    // two of Bravo Site's six people move to Alpha Site BEFORE the survey opens, so Bravo Site is a group of four (Alpha Site fourteen)
    for (const p of w.people.slice(12, 14)) await db.employee.update({ where: { id: p.employeeId }, data: { currentClientId: w.alpha.id } });
    const { s } = await run(w, "SITE");
    const seen: string[] = [];
    for (const [name, order] of orders) {
      const r = await resultsInOrder(w, s.id, order);
      const q = r.questions[0];
      expect(q.bySite!.shown.map((g) => g.label), name).toEqual(["Alpha Site"]);
      expect(q.bySite!.shown.every((g) => g.invited >= 10), name).toBe(true);
      expect(JSON.stringify(r), name).not.toMatch(/Bravo Site/); // the group of four is never named
      expect(q.bySite!.other, name).toMatchObject({ invited: 16, shown: true }); // the four are inside the combined row with the twelve who have no site
      seen.push(JSON.stringify(q.bySite));
    }
    expect(new Set(seen).size).toBe(1);
  }, 240_000);
});
