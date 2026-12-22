import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { addDays, iso } from "@/lib/dates";
import { surveyCodeLimiter, surveyCodeSurveyLimiter } from "@/lib/rate-limit";
import { addQuestion, closeSurvey, createSurvey, openSurvey, results, submitAsEmployee, submitWithCode } from "@/server/services/survey";
import { rewriteAllClosedSurveys, rewriteClosedSurvey } from "@/server/services/survey-rewrite";
import { placeHold, releaseHold } from "@/server/services/retention-schedule";
import { createEmployee } from "@/server/services/employees";
import { todayUtc } from "@/server/services/hr-policy";
import { isolatedOrg, uid } from "../helpers";

/**
 * Survey rewrite at close (founder, 2026-12-22). A person's access-code row and their answers are written in one transaction, so PostgreSQL stamps them with one transaction number (xmin): someone
 * with direct database access could pair them. When a survey has closed, its code rows and answers are rewritten together, so every row carries the same number. Nothing they say changes.
 * Invented people only.
 */
const today = () => iso(todayUtc());

async function login(t: Awaited<ReturnType<typeof isolatedOrg>>, role: Ctx["role"], employeeId: string | null = null): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: t.org.id, email: `${role.toLowerCase()}-${uid()}@rw.test`.toLowerCase(), name: `${role} ${uid()}`, role, passwordHash: "x", employeeId } });
  return { userId: u.id, orgId: t.org.id, role, name: u.name, email: u.email, employeeId };
}

/** A company with six guards and an open survey (one rating, one comment); `answered` of them have answered, one by one, half signed in and half by code. */
async function world(answered = 6) {
  const t = await isolatedOrg();
  const hr = await login(t, "HR_ADMIN");
  const guards: Awaited<ReturnType<typeof createEmployee>>[] = [];
  for (let i = 0; i < 6; i++) guards.push(await createEmployee(hr, { firstName: "Gbenga", lastName: `Rw${i}`, employmentDate: "2023-01-05", categoryId: t.guardId }));
  const s = await createSurvey(hr, { title: "Working here", opensOn: today(), closesOn: iso(addDays(todayUtc(), 14)) } as never);
  const q1 = await addQuestion(hr, s.id, { kind: "SCALE", text: "I feel safe at my site" });
  const q2 = await addQuestion(hr, s.id, { kind: "COMMENT", text: "What would you change?" });
  const { sheet } = await openSurvey(hr, s.id);
  surveyCodeLimiter.reset();
  surveyCodeSurveyLimiter.reset();
  const answers = (i: number) => [{ questionId: q1.id, value: (i % 5) + 1 }, { questionId: q2.id, comment: `invented comment ${i}` }];
  const codeFor = (i: number) => sheet.find((c) => c.employeeNumber === guards[i].employeeNumber)!.code;
  for (let i = 0; i < answered; i++) {
    if (i % 2 === 0) await submitAsEmployee(await login(t, "EMPLOYEE", guards[i].id), s.id, answers(i));
    else expect((await submitWithCode(s.id, codeFor(i), answers(i), `ip-${uid()}`)).status).toBe("ok");
  }
  return { t, hr, surveyId: s.id, answers, codeFor, guards };
}

/** The transaction number PostgreSQL stamped on each row of a survey. */
async function stamps(surveyId: string) {
  const codes = await db.$queryRaw<{ x: string; status: string }[]>`SELECT xmin::text AS x, "status"::text AS status FROM "SurveyAccessCode" WHERE "surveyId" = ${surveyId}`;
  const responses = await db.$queryRaw<{ x: string }[]>`SELECT xmin::text AS x FROM "SurveyResponse" WHERE "surveyId" = ${surveyId}`;
  const answers = await db.$queryRaw<{ x: string }[]>`SELECT a.xmin::text AS x FROM "SurveyAnswer" a JOIN "SurveyResponse" r ON r."id" = a."responseId" WHERE r."surveyId" = ${surveyId}`;
  return { codes, responses, answers, all: new Set([...codes, ...responses, ...answers].map((r) => r.x)) };
}

/** Everything the rows say, in a fixed order, so a rewrite can be shown to change nothing. */
async function content(surveyId: string) {
  return {
    codes: await db.surveyAccessCode.findMany({ where: { surveyId }, orderBy: { id: "asc" } }),
    responses: await db.surveyResponse.findMany({ where: { surveyId }, orderBy: { id: "asc" } }),
    answers: await db.surveyAnswer.findMany({ where: { response: { surveyId } }, orderBy: { id: "asc" } }),
  };
}
const rewrittenAt = async (id: string) => (await db.survey.findUniqueOrThrow({ where: { id } })).answersRewrittenAt;
const closedByDate = (id: string) => db.survey.update({ where: { id }, data: { opensOn: addDays(todayUtc(), -10), closesOn: addDays(todayUtc(), -1) } });

describe("survey rewrite at close", () => {
  it("while the survey is open, each used code shares its transaction number with exactly one response (why this exists)", async () => {
    const w = await world(4);
    const s = await stamps(w.surveyId);
    const used = s.codes.filter((c) => c.status === "USED");
    expect(used).toHaveLength(4);
    for (const c of used) expect(s.responses.filter((r) => r.x === c.x)).toHaveLength(1);
    expect(await rewriteClosedSurvey(w.surveyId)).toBe(false); // an open survey is never touched
    expect((await stamps(w.surveyId)).all).toEqual(s.all);
    expect(await rewrittenAt(w.surveyId)).toBeNull();
  }, 240_000);

  it("closing leaves one transaction number on every code, response and answer, and changes nothing they say", async () => {
    const w = await world();
    const other = await world(3);
    const hidden = await db.surveyAnswer.findFirstOrThrow({ where: { response: { surveyId: w.surveyId }, comment: { not: null } } });
    await db.surveyAnswer.update({ where: { id: hidden.id }, data: { hidden: true, hiddenReason: "names a person" } });
    const before = await content(w.surveyId);
    const otherBefore = await stamps(other.surveyId);
    await closeSurvey(w.hr, w.surveyId);
    expect((await stamps(w.surveyId)).all.size).toBe(1);
    expect(await content(w.surveyId)).toEqual(before);
    expect(await rewrittenAt(w.surveyId)).not.toBeNull();
    expect((await stamps(other.surveyId)).all).toEqual(otherBefore.all); // another company's survey is not touched
    const log = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "SURVEY_ANSWERS_REWRITTEN" } });
    expect(log).toHaveLength(1);
    expect(log[0].entityId).toBe(w.surveyId);
    expect(log[0].newValue).toEqual({ codes: 6, responses: 6, answers: 12 });
    expect(JSON.stringify(log[0])).not.toContain("invented comment");
  }, 240_000);

  it("runs once: a second run changes nothing", async () => {
    const w = await world();
    await closeSurvey(w.hr, w.surveyId);
    const after = await stamps(w.surveyId);
    expect(await rewriteClosedSurvey(w.surveyId)).toBe(false);
    expect((await stamps(w.surveyId)).all).toEqual(after.all);
  }, 240_000);

  it("a survey closed by its date is rewritten by the daily job", async () => {
    const w = await world();
    await closedByDate(w.surveyId);
    expect((await stamps(w.surveyId)).all.size).toBeGreaterThan(1);
    const before = await content(w.surveyId);
    expect((await rewriteAllClosedSurveys()).failed).toBe(0);
    expect((await stamps(w.surveyId)).all.size).toBe(1);
    expect(await content(w.surveyId)).toEqual(before);
  }, 240_000);

  it("a survey closed by its date is rewritten when its results are first opened", async () => {
    const w = await world();
    await closedByDate(w.surveyId);
    const view = await results(w.hr, w.surveyId);
    expect(view.questions[0].summary).not.toBeNull();
    expect((await stamps(w.surveyId)).all.size).toBe(1);
  }, 240_000);

  it("is held back while survey answers are under a legal hold, and done after the release", async () => {
    const w = await world();
    const hold = await placeHold(w.hr, { scope: "CATEGORY", category: "RAW_SURVEYS", reason: "An invented dispute about the survey answers", reviewOn: iso(addDays(todayUtc(), 30)) });
    await closeSurvey(w.hr, w.surveyId);
    expect((await stamps(w.surveyId)).all.size).toBeGreaterThan(1);
    expect(await rewrittenAt(w.surveyId)).toBeNull();
    // only the Company Administrator may release a hold, never HR
    await expect(releaseHold(w.hr, hold.id, "The invented dispute is settled")).rejects.toThrow(/permission/i);
    await releaseHold(await login(w.t, "COMPANY_ADMIN"), hold.id, "The invented dispute is settled");
    expect(await rewriteClosedSurvey(w.surveyId)).toBe(true);
    expect((await stamps(w.surveyId)).all.size).toBe(1);
  }, 240_000);

  it("refuses an answer that arrives after the rewrite, so no late answer stays linked to its code", async () => {
    const w = await world(3);
    await db.survey.update({ where: { id: w.surveyId }, data: { answersRewrittenAt: new Date() } }); // as if the rewrite ran between the person's check and their submission
    expect((await submitWithCode(w.surveyId, w.codeFor(3), w.answers(3), `ip-${uid()}`)).status).toBe("invalid");
    expect(await db.surveyResponse.count({ where: { surveyId: w.surveyId } })).toBe(3);
    expect((await stamps(w.surveyId)).codes.filter((c) => c.status === "ACTIVE")).toHaveLength(3);
  }, 240_000);
});
