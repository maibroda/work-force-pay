/**
 * The rewrite of a closed survey's records (founder, 2026-12-22).
 *
 * WHY. A person's access-code row is marked used and their answers are written in ONE transaction, so PostgreSQL stamps them with one transaction number: someone with direct access to the database could
 * pair a person with their answers. The application never could and still cannot; this removes the trace from the database as well.
 *
 * WHAT. Once a survey has closed, every access-code row, response and answer of that survey is taken out and put back in ONE transaction, in an order that has nothing to do with when anyone answered
 * (codes by employee, responses and answers by their random ids). Every row then carries the same transaction number. Nothing any row SAYS changes: same ids, same values, same hidden comments.
 *
 * WHEN. On the Close button; for a survey that closes by its date, from the daily retention job, and when its results are first opened. It runs once (Survey.answersRewrittenAt). It is NOT run while
 * survey answers are under a legal hold: breaking the trace cannot be undone. It runs after the release.
 *
 * WHAT IT CANNOT DO. While a survey is open the trace exists, and backups and database logs made before the rewrite keep it. So the screens say "confidential", never "anonymous".
 */
import { iso } from "@/lib/dates";
import { surveyState } from "@/lib/survey";
import { db } from "./_base";
import { todayUtc } from "./hr-policy";
import { categoryHeld } from "./retention-holds";

/** Rewrites one closed survey. False when there was nothing to do: not closed, already rewritten, its raw answers already deleted, or under a legal hold. */
export async function rewriteClosedSurvey(surveyId: string, today = iso(todayUtc())): Promise<boolean> {
  const s = await db.survey.findUnique({ where: { id: surveyId }, select: { organizationId: true, status: true, opensOn: true, closesOn: true, rawDeletedAt: true, answersRewrittenAt: true } });
  if (!s || s.answersRewrittenAt || s.rawDeletedAt) return false;
  if (surveyState(s.status, iso(s.opensOn), iso(s.closesOn), today) !== "CLOSED") return false;
  if (await categoryHeld(s.organizationId, "RAW_SURVEYS")) return false;

  const done = await db.$transaction(
    async (tx) => {
      // held exclusively until the end: an answer being sent takes the same row in share mode, so it either lands before this and is rewritten, or arrives after and is refused
      await tx.$queryRaw`SELECT "id" FROM "Survey" WHERE "id" = ${surveyId} FOR UPDATE`;
      const now = await tx.survey.findUniqueOrThrow({ where: { id: surveyId }, select: { rawDeletedAt: true, answersRewrittenAt: true } });
      if (now.answersRewrittenAt || now.rawDeletedAt) return false; // another run got here first

      const codes = await tx.surveyAccessCode.findMany({ where: { surveyId }, orderBy: [{ employeeId: "asc" }, { id: "asc" }] });
      const responses = await tx.surveyResponse.findMany({ where: { surveyId }, orderBy: { id: "asc" } });
      const answers = await tx.surveyAnswer.findMany({ where: { response: { surveyId } }, orderBy: { id: "asc" } });

      await tx.surveyAnswer.deleteMany({ where: { response: { surveyId } } });
      await tx.surveyResponse.deleteMany({ where: { surveyId } });
      await tx.surveyAccessCode.deleteMany({ where: { surveyId } });
      await tx.surveyAccessCode.createMany({ data: codes });
      await tx.surveyResponse.createMany({ data: responses });
      await tx.surveyAnswer.createMany({ data: answers });

      await tx.survey.update({ where: { id: surveyId }, data: { answersRewrittenAt: new Date() } });
      await tx.auditLog.create({
        data: { organizationId: s.organizationId, userName: "System (survey privacy)", action: "SURVEY_ANSWERS_REWRITTEN", entity: "Survey", entityId: surveyId, newValue: { codes: codes.length, responses: responses.length, answers: answers.length } },
      });
      return true;
    },
    { maxWait: 10_000, timeout: 120_000 },
  );

  // clears the old row versions now rather than whenever the database next cleans up by itself; a refusal (no right to) is not a failure
  if (done) await db.$executeRaw`VACUUM "SurveyAccessCode", "SurveyResponse", "SurveyAnswer"`.catch(() => undefined);
  return done;
}

/** For the daily job: every closed survey still to be rewritten, in every company. One that fails does not stop the others. */
export async function rewriteAllClosedSurveys(today = iso(todayUtc())): Promise<{ rewritten: number; failed: number }> {
  const waiting = await db.survey.findMany({ where: { answersRewrittenAt: null, rawDeletedAt: null, status: { in: ["OPEN", "CLOSED"] } }, select: { id: true }, orderBy: { id: "asc" } });
  let rewritten = 0;
  let failed = 0;
  for (const s of waiting) {
    try {
      if (await rewriteClosedSurvey(s.id, today)) rewritten++;
    } catch (e) {
      failed++;
      console.error(`Survey rewrite failed for survey ${s.id}: ${e instanceof Error ? e.name : "unknown error"}`);
    }
  }
  return { rewritten, failed };
}
