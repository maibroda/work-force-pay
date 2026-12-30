/**
 * Employment contracts — the employee's own terms (not the client service `Contract`). Tracks type,
 * probation, notice period and renewals; raises alerts for contracts nearing expiry and probation
 * reviews coming due. One contract per employee is ACTIVE at a time; a renewal or a probation
 * confirmation supersedes the old one and links back to it, so the full history stays intact.
 */
import { z } from "zod";
import type { Ctx } from "@/lib/auth/context";
import { addDays, d, iso } from "@/lib/dates";
import { addMonths } from "@/lib/leave";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { assertProbationAppraisalAllows, probationAppraisalFor } from "./appraisals";
import { checkAgainstReason, decisionConflict, departsFromRecommendation, employeeLine, type ProbationDecisionKind } from "@/lib/probation";
import { num } from "@/lib/money";
import { getHrPolicy, todayUtc } from "./hr-policy";
import { nextNumber } from "./numbering";

const opt = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined));

export const EMPLOYMENT_TYPES = ["PERMANENT", "FIXED_TERM", "PROBATION", "CASUAL", "CONSULTANT", "INTERNSHIP"] as const;
type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];
const NEEDS_END_DATE: EmploymentType[] = ["FIXED_TERM", "CASUAL", "CONSULTANT", "INTERNSHIP"];
const NO_PROBATION: EmploymentType[] = ["CASUAL", "CONSULTANT", "INTERNSHIP"];
const GONE = ["EXITED", "TERMINATED", "RESIGNED"];

export const contractSchema = z.object({
  employeeId: z.string().min(1),
  type: z.enum(EMPLOYMENT_TYPES),
  jobTitle: z.string().trim().min(2, "A job title is required"),
  startDate: z.string().min(10, "Start date is required"),
  endDate: opt,
  probationMonths: z.coerce.number().int().min(0).max(24).optional(),
  noticePeriodDays: z.coerce.number().int().min(0).max(365).optional(),
  signedDate: opt,
  documentReference: opt,
  notes: opt,
});
export type ContractInput = z.input<typeof contractSchema>;

type Resolved = {
  type: EmploymentType;
  startDate: Date;
  endDate: Date | null;
  probationMonths: number;
  probationEndDate: Date | null;
  noticePeriodDays: number;
};

/** Applies the type rules (end date, probation) and fills policy defaults. */
async function resolveTerms(orgId: string, v: z.output<typeof contractSchema>): Promise<Resolved> {
  const policy = await getHrPolicy(orgId);
  const startDate = d(v.startDate);
  const endDate = v.endDate ? d(v.endDate) : null;
  if (NEEDS_END_DATE.includes(v.type) && !endDate)
    throw new BusinessError(`A ${v.type.replace(/_/g, " ").toLowerCase()} contract needs an end date.`);
  if ((v.type === "PERMANENT" || v.type === "PROBATION") && endDate)
    throw new BusinessError("A permanent or probationary contract has no end date — it runs until it's renewed or ends.");
  if (endDate && endDate <= startDate) throw new BusinessError("The end date must be after the start date.");
  let probationMonths = v.probationMonths ?? (v.type === "PROBATION" ? policy.defaultProbationMonths : 0);
  if (NO_PROBATION.includes(v.type)) probationMonths = 0;
  if (v.type === "PROBATION" && probationMonths < 1)
    throw new BusinessError("A probationary contract needs a probation period of at least 1 month.");
  if (probationMonths > policy.maxProbationMonths)
    throw new BusinessError(`Probation can't be longer than ${policy.maxProbationMonths} month(s) under the HR policy.`);
  return {
    type: v.type,
    startDate,
    endDate,
    probationMonths,
    probationEndDate: probationMonths ? addDays(addMonths(startDate, probationMonths), -1) : null,
    noticePeriodDays: v.noticePeriodDays ?? policy.defaultNoticeDays,
  };
}

export async function createContractInTx(ctx: Ctx, tx: Tx, v: z.output<typeof contractSchema>, previousContractId?: string) {
  const emp = await tx.employee.findFirst({ where: { id: v.employeeId, organizationId: ctx.orgId } });
  if (!emp) throw new BusinessError("Employee not found.");
  if (GONE.includes(emp.status)) throw new BusinessError(`${emp.employeeNumber} has already exited.`);
  const terms = await resolveTerms(ctx.orgId, v);
  const contractNumber = await nextNumber(tx, ctx.orgId, "EMPLOYMENT_CONTRACT");
  const contract = await tx.employmentContract.create({
    data: {
      organizationId: ctx.orgId,
      contractNumber,
      employeeId: v.employeeId,
      type: terms.type,
      jobTitle: v.jobTitle,
      startDate: terms.startDate,
      endDate: terms.endDate,
      probationMonths: terms.probationMonths,
      probationEndDate: terms.probationEndDate,
      probationOutcome: terms.probationMonths ? "PENDING" : null,
      noticePeriodDays: terms.noticePeriodDays,
      signedDate: v.signedDate ? d(v.signedDate) : null,
      documentReference: v.documentReference ?? null,
      previousContractId: previousContractId ?? null,
      notes: v.notes ?? null,
      createdBy: ctx.name,
    },
  });
  await logAudit(
    ctx,
    { action: "EMPLOYMENT_CONTRACT_CREATE", entity: "Employee", entityId: v.employeeId, newValue: contractAudit(contract) },
    tx,
  );
  return contract;
}

/**
 * What the audit log says about a contract: its number, type and dates, never its notes (they hold free text about a person, including the lines a probation decision writes). The audit log is read by
 * the administrators and the auditor, it is append-only, and erasing a person cannot reach it; the contract itself holds everything for the people who may read it.
 */
const contractAudit = (c: { contractNumber: string; type: string; startDate: Date; endDate: Date | null; probationMonths: number }) => ({
  contractNumber: c.contractNumber,
  type: c.type,
  startDate: iso(c.startDate),
  endDate: c.endDate ? iso(c.endDate) : null,
  probationMonths: c.probationMonths,
});

/** Records a new contract for an employee who has none in force (use renew for an existing one). */
export async function createContract(ctx: Ctx, raw: ContractInput) {
  assertCan(ctx, "hr.manage");
  const v = contractSchema.parse(raw);
  return db.$transaction(async (tx) => {
    const active = await tx.employmentContract.findFirst({
      where: { organizationId: ctx.orgId, employeeId: v.employeeId, status: "ACTIVE" },
    });
    if (active)
      throw new BusinessError(`This employee already has an active contract (${active.contractNumber}) — renew it instead.`);
    return createContractInTx(ctx, tx, v);
  });
}

export const renewSchema = z.object({
  type: z.enum(EMPLOYMENT_TYPES).optional(),
  jobTitle: opt,
  startDate: opt,
  endDate: opt,
  noticePeriodDays: z.coerce.number().int().min(0).max(365).optional(),
  signedDate: opt,
  documentReference: opt,
  notes: opt,
});

/** Supersedes the active contract with a new one (extension, new terms, or conversion to permanent). */
export async function renewContract(ctx: Ctx, id: string, raw: z.input<typeof renewSchema>) {
  assertCan(ctx, "hr.manage");
  const r = renewSchema.parse(raw);
  const old = await db.employmentContract.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!old) throw new BusinessError("Contract not found.");
  if (old.status !== "ACTIVE") throw new BusinessError("Only the active contract can be renewed.");
  // a probation that is still undecided is decided only through a probation decision, never by renewing the contract: renewing it, or converting it to permanent here, would skip the decision
  // record and the approval it needs (hr.approve, and with the workflow on the recommendation, the HR review and the independent decider). Governance step 4 closed the gap that remained
  // with the workflow off, where renewing needed only hr.manage.
  if (old.probationOutcome === "PENDING" || old.probationOutcome === "EXTENDED") {
    throw new BusinessError(
      (await getHrPolicy(ctx.orgId)).probationWorkflow
        ? "This probation is still waiting for a decision. Decide it through the probation review (recommendation, HR review, independent decision) instead of renewing the contract."
        : "This probation is still waiting for a decision. Confirm, extend or fail it first (on this contract's page), then renew if you still need to: renewing now would skip the decision record.",
    );
  }
  // a probation recorded as FAILED is not renewed as an ordinary renewal: that skipped every control the founder asked for (a documented justification, HR review, an independent decision,
  // measurable expectations, a formal statement to the employee). The only way back is a reconsideration (src/server/services/probation-reconsideration.ts), where the company has switched it on.
  if (old.probationOutcome === "FAILED") {
    throw new BusinessError(
      "This probation was recorded as failed, so the contract can't be renewed as an ordinary renewal. Where the company has switched it on, the employee's supervisor can ask for a reconsideration within the window after the failed decision; otherwise the exit process applies.",
    );
  }
  const startStr = r.startDate ?? (old.endDate ? iso(addDays(old.endDate, 1)) : undefined);
  if (!startStr) throw new BusinessError("Give the start date of the renewed contract.");
  const startDate = d(startStr);
  if (startDate <= old.startDate) throw new BusinessError("The renewal must start after the current contract started.");
  const type = r.type ?? (old.type === "PROBATION" ? "PERMANENT" : old.type);
  return db.$transaction(async (tx) => {
    await tx.employmentContract.update({
      where: { id },
      data: {
        status: "SUPERSEDED",
        ...(!old.endDate || old.endDate >= startDate ? { endDate: addDays(startDate, -1) } : {}),
      },
    });
    const next = await createContractInTx(
      ctx,
      tx,
      {
        employeeId: old.employeeId,
        type,
        jobTitle: r.jobTitle ?? old.jobTitle,
        startDate: startStr,
        endDate: r.endDate,
        probationMonths: 0,
        noticePeriodDays: r.noticePeriodDays ?? old.noticePeriodDays,
        signedDate: r.signedDate,
        documentReference: r.documentReference,
        notes: r.notes,
      },
      old.id,
    );
    await logAudit(
      ctx,
      { action: "EMPLOYMENT_CONTRACT_RENEW", entity: "Employee", entityId: old.employeeId, oldValue: contractAudit(old), newValue: contractAudit(next) },
      tx,
    );
    return next;
  });
}

export const probationDecisionSchema = z.object({
  decision: z.enum(["CONFIRMED", "FAILED", "EXTENDED"]),
  note: opt,
  extensionMonths: z.coerce.number().int().min(1).max(12).optional(),
  effectiveDate: opt,
  noticePeriodDays: z.coerce.number().int().min(0).max(365).optional(),
});

/**
 * HR's probation review: confirm (converting a probationary contract to permanent), extend, or fail. Every decision is also kept as a record (ProbationDecision):
 * who, when, why, and a snapshot of the signed-off probation appraisal behind it. Two rules apply when there is a probation appraisal: **the person who reviewed or
 * signed it off does not also decide**, and **a decision against its recommendation needs a fuller reason** (it is never blocked, and it is marked).
 */
export async function decideProbation(ctx: Ctx, id: string, raw: z.input<typeof probationDecisionSchema>) {
  assertCan(ctx, "hr.approve");
  // with the probation workflow on, the decision goes through recommendation, HR review and an independent decider (src/server/services/probation-workflow.ts), never directly
  if ((await getHrPolicy(ctx.orgId)).probationWorkflow) throw new BusinessError("This company decides probation through a recommendation, an HR review and an independent decision: open the probation review instead.");
  return applyProbationDecision(ctx, id, raw);
}

/** The review a decision completes, when the probation workflow is on (set by the workflow service only). */
export interface ProbationReviewLink {
  reviewId: string;
  /** The statement the employee receives, if any. */
  feedback: string | null;
  /** The decision was not the one the manager recommended. */
  against: boolean;
}

/**
 * The decision itself, shared by the direct path (above, workflow off) and the workflow (workflow on): the place a contract's probation outcome changes (the one other place is the extension of a
 * FAILED probation after a reconsideration, probation-reconsideration.ts, which never edits the failed decision). The caller has
 * already checked who may decide. With a review link, the review is completed in the same transaction as the contract change.
 */
export async function applyProbationDecision(ctx: Ctx, id: string, raw: z.input<typeof probationDecisionSchema>, link?: ProbationReviewLink) {
  const v = probationDecisionSchema.parse(raw);
  const c = await db.employmentContract.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!c) throw new BusinessError("Contract not found.");
  if (c.status !== "ACTIVE") throw new BusinessError("Only an active contract has a probation to review.");
  if (c.probationOutcome !== "PENDING" && c.probationOutcome !== "EXTENDED")
    throw new BusinessError(c.probationOutcome ? `Probation was already ${c.probationOutcome.toLowerCase()}.` : "This contract has no probation.");
  if (v.decision !== "CONFIRMED" && (!v.note || v.note.length < 5))
    throw new BusinessError("Record the reason for this probation decision.");

  // the probation appraisal behind this decision: its reviewer and approver do not decide, and a decision against its recommendation needs a fuller reason
  const appraisal = await probationAppraisalFor(ctx.orgId, c);
  const conflict = decisionConflict(ctx.userId, appraisal ? { reviewerUserId: appraisal.reviewerUserId, approvedByUserId: appraisal.approvedByUserId } : null);
  if (conflict) throw new BusinessError(conflict);
  const released = appraisal && (appraisal.status === "APPROVED" || appraisal.status === "ACKNOWLEDGED") ? appraisal : null;
  const against = departsFromRecommendation(v.decision, released?.recommendation ?? null);
  if (against) {
    const bad = checkAgainstReason(v.note);
    if (bad) throw new BusinessError(bad);
  }
  const record = (effectiveDate: Date | null, extensionMonths: number | null = null) => ({
    organizationId: ctx.orgId,
    employeeId: c.employeeId,
    contractId: c.id,
    decision: v.decision,
    decidedByUserId: ctx.userId,
    decidedBy: ctx.name,
    note: v.note ?? null,
    extensionMonths,
    effectiveDate,
    appraisalId: released?.id ?? null,
    appraisalScore: released?.overallScore != null ? Math.round(num(released.overallScore) * 100) : null,
    appraisalRecommendation: released?.recommendation ?? null,
    againstRecommendation: against,
    reviewId: link?.reviewId ?? null,
  });
  // completes the review in the same transaction as the contract change (workflow on)
  const complete = (tx: Tx) =>
    link
      ? tx.probationReview.update({
          where: { id: link.reviewId },
          data: { status: "DECIDED", decidedAt: new Date(), decidedAgainstRecommendation: link.against, feedbackText: link.feedback, feedbackByUserId: link.feedback ? ctx.userId : null, feedbackAt: link.feedback ? new Date() : null },
        })
      : null;

  if (v.decision === "EXTENDED") {
    const policy = await getHrPolicy(ctx.orgId);
    if (!v.extensionMonths) throw new BusinessError("Say how many months to extend probation by.");
    const total = c.probationMonths + v.extensionMonths;
    if (total > policy.maxProbationMonths)
      throw new BusinessError(`Probation would reach ${total} month(s); the HR policy allows at most ${policy.maxProbationMonths}.`);
    const newEnd = addDays(addMonths(addDays(c.probationEndDate!, 1), v.extensionMonths), -1);
    return db.$transaction(async (tx) => {
      const updated = await tx.employmentContract.update({
        where: { id },
        data: {
          probationMonths: total,
          probationEndDate: newEnd,
          probationOutcome: "EXTENDED",
          probationExtensions: { increment: 1 },
          notes: [c.notes, `Probation extended ${v.extensionMonths}m: ${v.note}`].filter(Boolean).join("\n"),
        },
      });
      await tx.probationDecision.create({ data: record(newEnd, v.extensionMonths) });
      await complete(tx);
      // the decision, the months and the new end date: never the reason (it is on the probation decision, which erasure clears) or the contract's notes
      await logAudit(ctx, { action: "PROBATION_EXTEND", entity: "Employee", entityId: c.employeeId, newValue: { contractId: c.id, decision: "EXTENDED", extensionMonths: v.extensionMonths, probationEndDate: iso(newEnd) } }, tx);
      return { contract: updated, next: null };
    });
  }

  if (v.decision === "FAILED") {
    return db.$transaction(async (tx) => {
      const updated = await tx.employmentContract.update({
        where: { id },
        data: { probationOutcome: "FAILED", notes: [c.notes, `Probation failed: ${v.note}`].filter(Boolean).join("\n") },
      });
      await tx.probationDecision.create({ data: record(null) });
      await complete(tx);
      await logAudit(ctx, { action: "PROBATION_FAIL", entity: "Employee", entityId: c.employeeId, newValue: { contractId: c.id, decision: "FAILED" } }, tx);
      return { contract: updated, next: null };
    });
  }

  // CONFIRMED
  await assertProbationAppraisalAllows(ctx.orgId, c);
  return db.$transaction(async (tx) => {
    const confirmed = await tx.employmentContract.update({ where: { id }, data: { probationOutcome: "CONFIRMED" } });
    let next = null;
    let permanentFrom: Date | null = null;
    if (c.type === "PROBATION") {
      const startStr = v.effectiveDate ?? iso(addDays(c.probationEndDate ?? todayUtc(), 1));
      if (d(startStr) <= c.startDate) throw new BusinessError("The confirmation date must be after the contract started.");
      permanentFrom = d(startStr);
      await tx.employmentContract.update({
        where: { id },
        data: { status: "SUPERSEDED", endDate: addDays(d(startStr), -1) },
      });
      next = await createContractInTx(
        ctx,
        tx,
        {
          employeeId: c.employeeId,
          type: "PERMANENT",
          jobTitle: c.jobTitle,
          startDate: startStr,
          probationMonths: 0,
          noticePeriodDays: v.noticePeriodDays ?? c.noticePeriodDays,
          endDate: undefined,
          signedDate: undefined,
          documentReference: undefined,
          notes: v.note ? `Confirmed after probation: ${v.note}` : "Confirmed after probation",
        },
        c.id,
      );
    }
    await tx.probationDecision.create({ data: record(permanentFrom) });
    await complete(tx);
    await logAudit(ctx, { action: "PROBATION_CONFIRM", entity: "Employee", entityId: c.employeeId, newValue: { contractId: c.id, decision: "CONFIRMED", ...(next ? { permanentContract: next.contractNumber } : {}), ...(permanentFrom ? { permanentFrom: iso(permanentFrom) } : {}) } }, tx);
    return { contract: confirmed, next };
  });
}

/** The decisions made about a contract's probation, newest first (anyone who can read contracts). */
export async function probationHistory(ctx: Ctx, contractId: string) {
  assertCan(ctx, "hr.view");
  const c = await db.employmentContract.findFirst({ where: { id: contractId, organizationId: ctx.orgId }, select: { id: true } });
  if (!c) throw new BusinessError("Contract not found.");
  return db.probationDecision.findMany({ where: { contractId, organizationId: ctx.orgId }, orderBy: [{ decidedAt: "desc" }, { id: "desc" }] });
}

/** HR records that the employee has been told. Only then does the employee see a line about the decision. */
export async function markProbationInformed(ctx: Ctx, decisionId: string) {
  assertCan(ctx, "hr.manage");
  const x = await db.probationDecision.findFirst({ where: { id: decisionId, organizationId: ctx.orgId } });
  if (!x) throw new BusinessError("Decision not found.");
  if (x.informedAt) throw new BusinessError("This decision is already marked as told to the employee.");
  const u = await db.probationDecision.update({ where: { id: decisionId }, data: { informedAt: new Date(), informedBy: ctx.name } });
  await logAudit(ctx, { action: "PROBATION_INFORMED", entity: "ProbationDecision", entityId: decisionId, newValue: { employeeId: x.employeeId, decision: x.decision } });
  return u;
}

/** The one line the signed-in employee sees about their latest probation decision that HR has told them about. Never the reasons. */
export async function myProbationOutcome(ctx: Ctx) {
  if (!ctx.employeeId) return null;
  // only the decision and its date: the decider's reasoning, the appraisal snapshot and any note are never fetched
  const x = await db.probationDecision.findFirst({
    where: { organizationId: ctx.orgId, employeeId: ctx.employeeId, informedAt: { not: null } },
    select: { decision: true, effectiveDate: true },
    orderBy: [{ decidedAt: "desc" }, { id: "desc" }],
  });
  if (!x) return null;
  const date = x.effectiveDate ? iso(x.effectiveDate) : null;
  const line = employeeLine({ decision: x.decision as ProbationDecisionKind, informed: true, date });
  return line ? { line, decision: x.decision as ProbationDecisionKind, date } : null;
}

/** Called when an exit is approved: the active contract ends on the last working date. */
export async function endActiveContract(tx: Tx, orgId: string, employeeId: string, date: Date, reason: string) {
  await tx.employmentContract.updateMany({
    where: { organizationId: orgId, employeeId, status: "ACTIVE" },
    data: { status: "TERMINATED", terminatedAt: date, terminationReason: reason },
  });
}

/** Flags every ACTIVE contract whose end date has passed as EXPIRED. */
export async function processExpiredContracts(ctx: Ctx) {
  assertCan(ctx, "hr.manage");
  const res = await db.employmentContract.updateMany({
    where: { organizationId: ctx.orgId, status: "ACTIVE", endDate: { lt: todayUtc() } },
    data: { status: "EXPIRED" },
  });
  if (res.count)
    await logAudit(ctx, { action: "EMPLOYMENT_CONTRACT_EXPIRE_SWEEP", entity: "EmploymentContract", newValue: { count: res.count } });
  return res.count;
}

export async function listContracts(
  ctx: Ctx,
  f: { status?: string; type?: string; q?: string; take?: number } = {},
) {
  assertCan(ctx, "hr.view");
  return db.employmentContract.findMany({
    where: {
      organizationId: ctx.orgId,
      ...(f.status ? { status: f.status as never } : {}),
      ...(f.type ? { type: f.type as never } : {}),
      ...(f.q
        ? {
            OR: [
              { contractNumber: { contains: f.q, mode: "insensitive" } },
              { jobTitle: { contains: f.q, mode: "insensitive" } },
              { employee: { firstName: { contains: f.q, mode: "insensitive" } } },
              { employee: { lastName: { contains: f.q, mode: "insensitive" } } },
              { employee: { employeeNumber: { contains: f.q, mode: "insensitive" } } },
            ],
          }
        : {}),
    },
    include: { employee: true },
    orderBy: [{ status: "asc" }, { endDate: "asc" }, { startDate: "desc" }],
    take: f.take ?? 300,
  });
}

export async function getContract(ctx: Ctx, id: string) {
  assertCan(ctx, "hr.view");
  return db.employmentContract.findFirst({
    where: { id, organizationId: ctx.orgId },
    include: { employee: true, previousContract: true, renewals: true },
  });
}

/** Contracts ending soon / already past their end date, probation reviews due, and staff with no contract on file. */
export async function contractAlerts(ctx: Ctx) {
  assertCan(ctx, "hr.view");
  const policy = await getHrPolicy(ctx.orgId);
  const today = todayUtc();
  const contractHorizon = addDays(today, policy.contractAlertDays);
  const probationHorizon = addDays(today, policy.probationAlertDays);
  const [ending, probation, noContract] = await Promise.all([
    db.employmentContract.findMany({
      where: { organizationId: ctx.orgId, status: "ACTIVE", endDate: { not: null, lte: contractHorizon } },
      include: { employee: true },
      orderBy: { endDate: "asc" },
    }),
    db.employmentContract.findMany({
      where: {
        organizationId: ctx.orgId,
        status: "ACTIVE",
        probationOutcome: { in: ["PENDING", "EXTENDED"] },
        probationEndDate: { not: null, lte: probationHorizon },
      },
      include: { employee: true },
      orderBy: { probationEndDate: "asc" },
    }),
    db.employee.findMany({
      where: {
        organizationId: ctx.orgId,
        status: { in: ["ACTIVE", "ON_LEAVE", "SUSPENDED"] },
        employmentContracts: { none: { status: "ACTIVE" } },
      },
      orderBy: { employeeNumber: "asc" },
      take: 500,
    }),
  ]);
  return {
    today,
    contractAlertDays: policy.contractAlertDays,
    probationAlertDays: policy.probationAlertDays,
    ending: ending.map((c) => ({ ...c, overdue: c.endDate! < today })),
    probation: probation.map((c) => ({ ...c, overdue: c.probationEndDate! < today })),
    noContract,
  };
}
