/**
 * Data retention for recruitment. A rejected or withdrawn candidate's personal details shouldn't be
 * kept for ever — most privacy laws (Nigeria's NDPA, GDPR and similar) limit it to what's needed.
 * Once a candidate has been out of the pipeline for longer than the HR policy's retention period,
 * their name, contact details, CV reference, notes and interview comments are removed and the record
 * is marked anonymized. What stays is what the business needs: that the person applied for a
 * requisition, the stage they reached, and any offer's numbers — not who they were.
 *
 * Hired candidates are never touched (they became employees), nor is anyone still in the pipeline.
 * Run daily by /api/cron/data-retention; HR can also run it on demand.
 */
import type { Ctx } from "@/lib/auth/context";
import { addMonths } from "@/lib/leave";
import { logger } from "@/lib/logger";
import { assertCan, db } from "./_base";
import { logAudit } from "./audit";
import { entitledOrgs } from "./entitlement-switch";
import { getHrPolicy } from "./hr-policy";
import { holdBlocks } from "@/lib/retention-schedule";
import { categoryHeld, liveHoldsByCompany } from "./retention-holds";

const REMOVED = "[removed]";

// What a company's result says when nothing was anonymised; the one-company routine and the all-companies shortcut both say exactly this.
const SKIP_OFF = "Retention is switched off (0 months).";
const SKIP_HELD = "A legal hold is in place on unsuccessful applicants: nothing was anonymised.";
const SKIP_NONE_DUE = "No candidate has passed the retention period.";

/** The stages a candidate can be parked in, out of the pipeline, and the day before which they are past the retention period. */
const PARKED_STAGES = ["REJECTED", "WITHDRAWN"] as const;
const retentionCutoff = (now: Date, months: number) => addMonths(new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`), -months);

export interface RetentionResult {
  organization: string;
  anonymized: number;
  skipped?: string;
}

/** Candidates whose details are past the retention period, as of `now`. */
async function eligibleCandidates(orgId: string, months: number, now: Date) {
  const cutoff = retentionCutoff(now, months);
  return db.candidate.findMany({
    where: {
      organizationId: orgId,
      stage: { in: [...PARKED_STAGES] },
      stageChangedAt: { lt: cutoff },
      anonymizedAt: null,
      employeeId: null,
    },
    select: { id: true },
  });
}

export async function anonymizeStaleCandidates(orgId: string, now = new Date()): Promise<RetentionResult> {
  const org = await db.organization.findUniqueOrThrow({ where: { id: orgId }, select: { name: true } });
  const policy = await getHrPolicy(orgId);
  if (policy.candidateRetentionMonths <= 0) return { organization: org.name, anonymized: 0, skipped: SKIP_OFF };
  if (await categoryHeld(orgId, "UNSUCCESSFUL_APPLICANTS")) return { organization: org.name, anonymized: 0, skipped: SKIP_HELD };
  const ids = (await eligibleCandidates(orgId, policy.candidateRetentionMonths, now)).map((c) => c.id);
  if (!ids.length) return { organization: org.name, anonymized: 0, skipped: SKIP_NONE_DUE };

  await db.$transaction(async (tx) => {
    await tx.candidate.updateMany({
      where: { id: { in: ids } },
      data: { firstName: "Anonymised", lastName: "Candidate", phone: null, email: null, resumeReference: null, notes: null, rejectionReason: REMOVED, anonymizedAt: now },
    });
    await tx.interview.updateMany({ where: { candidateId: { in: ids }, feedback: { not: null } }, data: { feedback: REMOVED } });
    await tx.candidateCheck.updateMany({ where: { candidateId: { in: ids }, notes: { not: null } }, data: { notes: null } });
    // the panel's words (scorecard and overall comments, the chair's recommendation note and the decision note); the scores, recommendations and the outcome stay
    await tx.scorecardScore.updateMany({ where: { panelMember: { interview: { candidateId: { in: ids } } }, comment: { not: null } }, data: { comment: null } });
    await tx.interviewPanelMember.updateMany({ where: { interview: { candidateId: { in: ids } }, comment: { not: null } }, data: { comment: null } });
    await tx.candidateSelection.updateMany({ where: { candidateId: { in: ids } }, data: { note: REMOVED, decisionNote: null } });
    // the screening evidence and the shortlist reason; the answers (met, not met, unclear) and the decision stay
    await tx.candidateScreening.updateMany({ where: { candidateId: { in: ids }, evidence: { not: null } }, data: { evidence: null } });
    await tx.candidateShortlist.updateMany({ where: { candidateId: { in: ids } }, data: { reason: REMOVED } });
    await tx.jobOffer.updateMany({ where: { candidateId: { in: ids } }, data: { declineReason: null, decisionNote: null } });
    await tx.auditLog.create({
      data: {
        organizationId: orgId,
        userName: "System (data retention)",
        action: "CANDIDATE_ANONYMIZE",
        entity: "Candidate",
        newValue: { count: ids.length, retentionMonths: policy.candidateRetentionMonths },
        metadata: { candidateIds: ids },
      },
    });
  });
  return { organization: org.name, anonymized: ids.length };
}

/**
 * For the scheduled job: the companies that have nothing to anonymise, and what to say about each, found with three queries for ALL companies (every HR policy, every live hold, and the oldest
 * parked candidate of every company) instead of several queries per company. A company is in the answer only when the one-company routine would have said the same thing, in the same order:
 * retention switched off, then a legal hold on unsuccessful applicants, then no candidate past the period. A company with no HR policy row yet is given its default row first (as the routine
 * would), then judged like the others. A company with a candidate past the period is left out (the routine anonymises them), so the full routine still runs for exactly those.
 */
async function companiesWithNothingToDo(orgIds: readonly string[], now: Date): Promise<Map<string, string>> {
  // a company with no HR policy row gets its default one, exactly as getHrPolicy makes it for the one-company routine, but for all such companies at once
  const have = new Set((await db.hrPolicy.findMany({ select: { organizationId: true } })).map((p) => p.organizationId));
  const missing = orgIds.filter((id) => !have.has(id));
  for (let i = 0; i < missing.length; i += 5000) await db.hrPolicy.createMany({ data: missing.slice(i, i + 5000).map((organizationId) => ({ organizationId })), skipDuplicates: true });
  const [policies, holds, oldest] = await Promise.all([
    db.hrPolicy.findMany({ select: { organizationId: true, candidateRetentionMonths: true } }),
    liveHoldsByCompany(),
    db.candidate.groupBy({ by: ["organizationId"], where: { stage: { in: [...PARKED_STAGES] }, anonymizedAt: null, employeeId: null }, _min: { stageChangedAt: true } }),
  ]);
  const oldestParked = new Map(oldest.map((o) => [o.organizationId, o._min.stageChangedAt]));
  const out = new Map<string, string>();
  for (const p of policies) {
    const months = p.candidateRetentionMonths;
    if (months <= 0) out.set(p.organizationId, SKIP_OFF);
    else if (holdBlocks(holds.get(p.organizationId) ?? [], { category: "UNSUCCESSFUL_APPLICANTS" })) out.set(p.organizationId, SKIP_HELD);
    else {
      const since = oldestParked.get(p.organizationId);
      if (!since || since >= retentionCutoff(now, months)) out.set(p.organizationId, SKIP_NONE_DUE);
    }
  }
  return out;
}

/** The scheduled job: every organization in turn; one failing never stops the rest. */
export async function runRetentionForAllOrgs(now = new Date()): Promise<RetentionResult[]> {
  const everyone = await db.organization.findMany({ select: { id: true, name: true } });
  const allowed = new Set(await entitledOrgs(everyone.map((o) => o.id), "data-retention")); // a company whose module is enforced and was not bought is skipped
  const orgs = everyone.filter((o) => allowed.has(o.id));
  let quiet = new Map<string, string>();
  try {
    quiet = await companiesWithNothingToDo(orgs.map((o) => o.id), now);
  } catch (e) {
    logger.error("retention_shortcut_failed", { error: e }); // not fatal: every company then gets the full routine, as before
  }
  const out: RetentionResult[] = [];
  for (const o of orgs) {
    try {
      const skipped = quiet.get(o.id);
      out.push(skipped ? { organization: o.name, anonymized: 0, skipped } : await anonymizeStaleCandidates(o.id, now));
    } catch (e) {
      logger.error("retention_org_failed", { organization: o.name, error: e });
      out.push({ organization: o.name, anonymized: 0, skipped: "Failed — see the server log." });
    }
  }
  return out;
}

/** HR running it on demand. */
export async function runRetentionNow(ctx: Ctx) {
  assertCan(ctx, "hr.configure");
  const r = await anonymizeStaleCandidates(ctx.orgId);
  await logAudit(ctx, { action: "RETENTION_RUN_NOW", entity: "HrPolicy", newValue: r });
  return r;
}

/** How many candidates are past the period, as of `now`, for the due view and the digest (read only). */
export async function dueCandidateCount(orgId: string, months: number, now: Date): Promise<number> {
  return months > 0 ? (await eligibleCandidates(orgId, months, now)).length : 0;
}

/** How many candidates the next run would anonymize, for the settings page. */
export async function retentionPreview(ctx: Ctx) {
  assertCan(ctx, "hr.view");
  const policy = await getHrPolicy(ctx.orgId);
  const months = policy.candidateRetentionMonths;
  const due = months > 0 ? (await eligibleCandidates(ctx.orgId, months, new Date())).length : 0;
  const done = await db.candidate.count({ where: { organizationId: ctx.orgId, anonymizedAt: { not: null } } });
  return { months, due, alreadyAnonymized: done };
}
