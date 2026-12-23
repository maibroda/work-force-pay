import { z } from "zod";
import type { Ctx } from "@/lib/auth/context";
import type { Permission } from "@/lib/auth/permissions";
import { d, iso } from "@/lib/dates";
import { secondPerson } from "@/lib/second-person";
import { otherHolders } from "./second-person";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { assertMayApproveEntry } from "./own-entry";
import { recordSensitiveAccess } from "./sensitive-access";
import {
  DEFAULT_EXIT_TEMPLATE,
  DEFAULT_ONBOARDING_TEMPLATE,
  getHrPolicy,
  instantiateExitTasks,
  instantiateOnboardingTasks,
} from "./hr-policy";
import { endActiveContract } from "./contracts";

const opt = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined));

/** The out-of-the-box checklists. Each organization edits its own copy under Settings → Checklists. */
export const ONBOARDING_TASKS = DEFAULT_ONBOARDING_TEMPLATE.map((t) => t.taskName);
export const EXIT_CLEARANCE_TASKS = DEFAULT_EXIT_TEMPLATE.map((t) => t.taskName);

async function assertEmployee(ctx: Ctx, employeeId: string) {
  const emp = await db.employee.findFirst({ where: { id: employeeId, organizationId: ctx.orgId } });
  if (!emp) throw new BusinessError("Employee not found.");
  return emp;
}

// ─────────────────────────────── Documents ───────────────────────────────

export const documentSchema = z.object({
  employeeId: z.string().min(1),
  documentType: z.enum([
    "NATIONAL_ID",
    "PASSPORT",
    "DRIVERS_LICENSE",
    "GUARD_LICENSE",
    "FIREARMS_LICENSE",
    "MEDICAL_CERTIFICATE",
    "POLICE_CLEARANCE",
    "EMPLOYMENT_CONTRACT",
    "ACADEMIC_CERTIFICATE",
    "OTHER",
  ]),
  documentNumber: opt,
  issueDate: opt,
  expiryDate: opt,
  fileReference: z.string().trim().min(1, "A filename, reference or description is required"),
  notes: opt,
});

export async function addDocument(ctx: Ctx, raw: z.input<typeof documentSchema>) {
  assertCan(ctx, "hr.manage");
  const v = documentSchema.parse(raw);
  await assertEmployee(ctx, v.employeeId);
  const doc = await db.employeeDocument.create({
    data: {
      organizationId: ctx.orgId,
      employeeId: v.employeeId,
      documentType: v.documentType,
      documentNumber: v.documentNumber ?? null,
      issueDate: v.issueDate ? d(v.issueDate) : null,
      expiryDate: v.expiryDate ? d(v.expiryDate) : null,
      fileReference: v.fileReference,
      notes: v.notes ?? null,
      uploadedBy: ctx.name,
    },
  });
  await logAudit(ctx, {
    action: "EMPLOYEE_DOCUMENT_ADD",
    entity: "Employee",
    entityId: v.employeeId,
    newValue: doc,
  });
  return doc;
}

export async function deleteDocument(ctx: Ctx, id: string) {
  assertCan(ctx, "hr.manage");
  const doc = await db.employeeDocument.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!doc) throw new BusinessError("Document not found.");
  await db.employeeDocument.delete({ where: { id } });
  await logAudit(ctx, {
    action: "EMPLOYEE_DOCUMENT_DELETE",
    entity: "Employee",
    entityId: doc.employeeId,
    oldValue: doc,
  });
}

/** Documents expiring within `withinDays` (or already expired) across the organization. */
export async function listExpiringDocuments(ctx: Ctx, withinDays = 60) {
  const cutoff = new Date(Date.now() + withinDays * 86400000);
  return db.employeeDocument.findMany({
    where: { organizationId: ctx.orgId, expiryDate: { not: null, lte: cutoff } },
    include: { employee: true },
    orderBy: { expiryDate: "asc" },
  });
}

// ─────────────────────────────── Training & certifications ───────────────────────────────

export const trainingSchema = z.object({
  employeeId: z.string().min(1),
  courseName: z.string().trim().min(1, "Course / certification name is required"),
  provider: opt,
  certificateNumber: opt,
  issueDate: z.string().min(10, "Issue date is required"),
  expiryDate: opt,
  fileReference: opt,
});

/** Records a certificate. `opts.enrolmentId` says it was created by a training attendance (so a correction can revoke exactly that record); `opts.tx` joins the caller's transaction. */
export async function addTraining(ctx: Ctx, raw: z.input<typeof trainingSchema>, opts: { enrolmentId?: string; tx?: Tx } = {}) {
  assertCan(ctx, "hr.manage");
  const v = trainingSchema.parse(raw);
  await assertEmployee(ctx, v.employeeId);
  const client = opts.tx ?? db;
  const rec = await client.employeeTraining.create({
    data: {
      organizationId: ctx.orgId,
      employeeId: v.employeeId,
      courseName: v.courseName,
      provider: v.provider ?? null,
      certificateNumber: v.certificateNumber ?? null,
      issueDate: d(v.issueDate),
      expiryDate: v.expiryDate ? d(v.expiryDate) : null,
      fileReference: v.fileReference ?? null,
      recordedBy: ctx.name,
      enrolmentId: opts.enrolmentId ?? null,
    },
  });
  await logAudit(ctx, {
    action: "EMPLOYEE_TRAINING_ADD",
    entity: "Employee",
    entityId: v.employeeId,
    newValue: rec,
  }, opts.tx ?? db);
  return rec;
}

export async function revokeTraining(ctx: Ctx, id: string, reason: string) {
  assertCan(ctx, "hr.manage");
  const rec = await db.employeeTraining.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!rec) throw new BusinessError("Training record not found.");
  const updated = await db.employeeTraining.update({ where: { id }, data: { status: "REVOKED" } });
  await logAudit(ctx, {
    action: "EMPLOYEE_TRAINING_REVOKE",
    entity: "Employee",
    entityId: rec.employeeId,
    oldValue: rec,
    newValue: updated,
    reason,
  });
  return updated;
}

/** Certifications expiring within `withinDays` (or already expired), excluding revoked ones. */
export async function listExpiringTrainings(ctx: Ctx, withinDays = 60) {
  const cutoff = new Date(Date.now() + withinDays * 86400000);
  return db.employeeTraining.findMany({
    where: {
      organizationId: ctx.orgId,
      status: { not: "REVOKED" },
      expiryDate: { not: null, lte: cutoff },
    },
    include: { employee: true },
    orderBy: { expiryDate: "asc" },
  });
}

// ─────────────────────────────── Disciplinary records ───────────────────────────────

export const disciplinarySchema = z.object({
  employeeId: z.string().min(1),
  type: z.enum([
    "QUERY",
    "VERBAL_WARNING",
    "WRITTEN_WARNING",
    "SUSPENSION",
    "TERMINATION_RECOMMENDATION",
    "COMMENDATION",
  ]),
  incidentDate: z.string().min(10, "Incident date is required"),
  description: z.string().trim().min(5, "A description is required"),
  actionTaken: opt,
  /** Set when the sanction comes out of an employee-relations case. */
  caseId: opt,
});

/**
 * What the audit log says about a sanction or a commendation: its id, type, status and incident day, and the case it came from, never the description, the action taken or anyone's remarks. A
 * sanction is a disciplinary record, read only by those with disciplinary access and recorded by record number when read; the audit log, which the administrators and the auditor read, must not
 * show the same words. It is append-only and cannot be reached when a person is erased. The record itself holds everything.
 */
const sanctionAudit = (r: { id: string; type: string; status: string; incidentDate: Date; caseId: string | null }) => ({
  recordId: r.id,
  type: r.type,
  status: r.status,
  incidentDate: iso(r.incidentDate),
  ...(r.caseId ? { caseId: r.caseId } : {}),
});

/** Raises a disciplinary action or commendation — PENDING until signed off (maker/checker). */
export async function raiseDisciplinary(ctx: Ctx, raw: z.input<typeof disciplinarySchema>) {
  assertCan(ctx, "hr.manage");
  const v = disciplinarySchema.parse(raw);
  // a sanction is discipline and needs the disciplinary permission too; praise (a commendation) needs only HR access
  if (v.type !== "COMMENDATION") assertCan(ctx, "discipline.manage");
  await assertEmployee(ctx, v.employeeId);
  if (v.caseId) {
    const c = await db.relationsCase.findFirst({ where: { id: v.caseId, organizationId: ctx.orgId } });
    if (!c || c.employeeId !== v.employeeId) throw new BusinessError("That case doesn't belong to this employee.");
  }
  const rec = await db.disciplinaryRecord.create({
    data: {
      organizationId: ctx.orgId,
      employeeId: v.employeeId,
      type: v.type,
      incidentDate: d(v.incidentDate),
      description: v.description,
      actionTaken: v.actionTaken ?? null,
      issuedBy: ctx.name,
      issuedByUserId: ctx.userId,
      caseId: v.caseId ?? null,
    },
  });
  await logAudit(ctx, {
    action: "DISCIPLINARY_RECORD_RAISE",
    entity: "Employee",
    entityId: v.employeeId,
    newValue: sanctionAudit(rec),
  });
  return rec;
}

/** Sanctions (not commendations) for the Disciplinary page: those still waiting for sign-off by default. */
export async function listSanctions(ctx: Ctx, f: { status?: "PENDING" | "APPROVED" | "REJECTED" } = {}) {
  assertCan(ctx, "discipline.view");
  const rows = await db.disciplinaryRecord.findMany({
    where: { organizationId: ctx.orgId, type: { not: "COMMENDATION" }, ...(f.status ? { status: f.status } : {}) },
    include: { employee: true },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  // governance step 5: the register shows sanctions with the people they are about, so opening it is recorded (a list and a count, never who or what); no entry when it shows nothing, and if
  // the entry cannot be written the read fails
  if (rows.length) await recordSensitiveAccess(ctx, { kind: "SANCTION", ref: "sanction-list", count: rows.length });
  return rows;
}

/** The rights an approver of a sanction needs: to approve, and the disciplinary right. */
const APPROVER_RIGHTS: Permission[] = ["hr.approve", "discipline.manage"];

/** What the approve button needs to know for this person: blocked (they raised it and someone else could approve), or needs a written reason (they are the only holder). */
export async function approvalAdvice(ctx: Ctx, id: string) {
  assertCan(ctx, "hr.approve");
  const rec = await db.disciplinaryRecord.findFirst({ where: { id, organizationId: ctx.orgId }, select: { type: true, issuedByUserId: true } });
  if (!rec) throw new BusinessError("Disciplinary record not found.");
  if (rec.type === "COMMENDATION" || !rec.issuedByUserId || rec.issuedByUserId !== ctx.userId) return { blocked: false, needsReason: false };
  const others = await otherHolders(ctx, APPROVER_RIGHTS);
  return { blocked: others > 0, needsReason: others === 0 };
}

/**
 * Signs off a sanction. Governance step 2b: the person who raised a sanction does not also approve it; where they are the only holder of the rights needed they may, with a written
 * reason of at least 20 characters, and the record is flagged. A commendation (praise) is unchanged, and a record raised before the rule has no recorded raiser, so it does not apply.
 */
export async function approveDisciplinary(ctx: Ctx, id: string, remarks?: string, opts: { reason?: string } = {}) {
  assertCan(ctx, "hr.approve");
  const rec = await db.disciplinaryRecord.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!rec) throw new BusinessError("Disciplinary record not found.");
  if (rec.type !== "COMMENDATION") assertCan(ctx, "discipline.manage");
  if (rec.status !== "PENDING") throw new BusinessError("Already decided.");
  let singleHolder = false;
  if (rec.type !== "COMMENDATION" && rec.issuedByUserId && rec.issuedByUserId === ctx.userId) {
    const verdict = secondPerson({ samePerson: true, otherHolders: await otherHolders(ctx, APPROVER_RIGHTS), reason: opts.reason, did: "raised this sanction", does: "approves it" });
    if (!verdict.ok) throw new BusinessError(verdict.error);
    singleHolder = verdict.singleHolder;
  }
  const updated = await db.disciplinaryRecord.update({
    where: { id },
    data: { status: "APPROVED", approvedBy: ctx.name, approvedByUserId: ctx.userId, remarks: remarks ?? null, approvedSingleHolder: singleHolder, approvedSingleReason: singleHolder ? (opts.reason ?? "").trim() : null },
  });
  // the audit entry carries the id, the type, the status and the single-holder flag, never the remarks, the reason or any of the record's words
  await logAudit(ctx, {
    action: "DISCIPLINARY_RECORD_APPROVE",
    entity: "Employee",
    entityId: rec.employeeId,
    newValue: { ...sanctionAudit(updated), approvedSingleHolder: updated.approvedSingleHolder },
  });
  return updated;
}

export async function rejectDisciplinary(ctx: Ctx, id: string, remarks: string) {
  assertCan(ctx, "hr.approve");
  const rec = await db.disciplinaryRecord.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!rec) throw new BusinessError("Disciplinary record not found.");
  if (rec.type !== "COMMENDATION") assertCan(ctx, "discipline.manage");
  if (rec.status !== "PENDING") throw new BusinessError("Already decided.");
  const updated = await db.disciplinaryRecord.update({
    where: { id },
    data: { status: "REJECTED", approvedBy: ctx.name, remarks },
  });
  await logAudit(ctx, {
    action: "DISCIPLINARY_RECORD_REJECT",
    entity: "Employee",
    entityId: rec.employeeId,
    newValue: sanctionAudit(updated),
  });
  return updated;
}

// ─────────────────────────────── Onboarding ───────────────────────────────

/** Stamps the organization's onboarding template onto a new hire — called automatically on hire. */
export async function seedOnboardingTasks(ctx: Ctx, employeeId: string, tx: Tx = db) {
  const emp = await tx.employee.findFirstOrThrow({ where: { id: employeeId, organizationId: ctx.orgId } });
  await instantiateOnboardingTasks(ctx, emp, tx);
}

export async function addOnboardingTask(ctx: Ctx, employeeId: string, taskName: string, dueDate?: string) {
  assertCan(ctx, "hr.manage");
  await assertEmployee(ctx, employeeId);
  const max = await db.onboardingTask.count({ where: { employeeId, organizationId: ctx.orgId } });
  const task = await db.onboardingTask.create({
    data: {
      organizationId: ctx.orgId,
      employeeId,
      taskName,
      dueDate: dueDate ? d(dueDate) : null,
      sortOrder: max,
    },
  });
  await logAudit(ctx, {
    action: "ONBOARDING_TASK_ADD",
    entity: "Employee",
    entityId: employeeId,
    // the step's id, status and due day, never its name (HR types it freely, so it can hold anything)
    newValue: { ...stepAudit(task), ...(task.dueDate ? { dueDate: iso(task.dueDate) } : {}) },
  });
  return task;
}

export async function completeOnboardingTask(ctx: Ctx, id: string) {
  assertCan(ctx, "hr.manage");
  const task = await db.onboardingTask.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!task) throw new BusinessError("Onboarding task not found.");
  if (task.documentTypeId) throw new BusinessError("This step is completed by its document: upload it for approval, or mark the step not applicable with a reason.");
  const updated = await db.onboardingTask.update({
    where: { id },
    data: { status: "DONE", completedBy: ctx.name, completedAt: new Date() },
  });
  await logAudit(ctx, {
    action: "ONBOARDING_TASK_COMPLETE",
    entity: "Employee",
    entityId: task.employeeId,
    newValue: stepAudit(updated),
  });
  return updated;
}

// ─────────────────────────────── Exit / offboarding ───────────────────────────────

export const exitSchema = z.object({
  employeeId: z.string().min(1),
  exitType: z.enum([
    "RESIGNATION",
    "TERMINATION",
    "END_OF_CONTRACT",
    "RETIREMENT",
    "ABSCONDMENT",
    "DECEASED",
  ]),
  noticeDate: z.string().min(10, "Notice date is required"),
  lastWorkingDate: z.string().min(10, "Last working date is required"),
  reason: z.string().trim().min(5, "A reason is required"),
  reasonCategory: z
    .enum([
      "BETTER_PAY",
      "CAREER_GROWTH",
      "RELOCATION",
      "PERSONAL_OR_HEALTH",
      "WORK_CONDITIONS",
      "MANAGER_RELATIONSHIP",
      "PERFORMANCE",
      "MISCONDUCT",
      "REDUNDANCY",
      "CONTRACT_END",
      "RETIREMENT",
      "DEATH",
      "OTHER",
    ])
    .optional()
    .or(z.literal("").transform(() => undefined)),
  /** Gross-misconduct dismissal — forfeits notice pay, gratuity and severance. */
  summaryDismissal: z.boolean().default(false),
});

const EXIT_TO_EMPLOYEE_STATUS: Record<string, string> = {
  RESIGNATION: "RESIGNED",
  TERMINATION: "TERMINATED",
  END_OF_CONTRACT: "TERMINATED",
  RETIREMENT: "EXITED",
  ABSCONDMENT: "TERMINATED",
  DECEASED: "EXITED",
};

/**
 * What the audit log says about an exit: its id, type, status and dates, the summary-dismissal flag, the reason category, and the rehire flag once it is known, never the reason, the remarks or the
 * exit-interview notes. Those are HR records, read by those with HR access; the audit log, which the administrators and the auditor read, must not show the same words. It is append-only and cannot be
 * reached when a person is erased. The exit record itself holds everything.
 */
const exitAudit = (r: {
  id: string;
  exitType: string;
  status: string;
  noticeDate: Date;
  lastWorkingDate: Date;
  summaryDismissal: boolean;
  reasonCategory: string | null;
  eligibleForRehire: boolean | null;
  exitInterviewDate: Date | null;
}) => ({
  recordId: r.id,
  exitType: r.exitType,
  status: r.status,
  noticeDate: iso(r.noticeDate),
  lastWorkingDate: iso(r.lastWorkingDate),
  summaryDismissal: r.summaryDismissal,
  ...(r.reasonCategory ? { reasonCategory: r.reasonCategory } : {}),
  ...(r.eligibleForRehire !== null ? { eligibleForRehire: r.eligibleForRehire } : {}),
  ...(r.exitInterviewDate ? { exitInterviewDate: iso(r.exitInterviewDate) } : {}),
});

/** What the audit log says about a checklist step being added, completed or waived: its id and status (and the exit it belongs to), never its name, a note on it or the reason for a waiver, which the step itself holds. */
const stepAudit = (t: { id: string; status: string; exitRecordId?: string }) => ({
  taskId: t.id,
  status: t.status,
  ...(t.exitRecordId ? { exitRecordId: t.exitRecordId } : {}),
});

/** Initiates offboarding — PENDING until HR/admin signs off (maker/checker, mirrors StaffMovement). */
export async function initiateExit(ctx: Ctx, raw: z.input<typeof exitSchema>) {
  assertCan(ctx, "hr.manage");
  const v = exitSchema.parse(raw);
  const emp = await assertEmployee(ctx, v.employeeId);
  if (["EXITED", "TERMINATED", "RESIGNED"].includes(emp.status))
    throw new BusinessError("This employee has already exited.");
  const existing = await db.exitRecord.findFirst({
    where: { employeeId: v.employeeId, organizationId: ctx.orgId, status: "PENDING" },
  });
  if (existing) throw new BusinessError("An exit is already pending for this employee.");
  if (d(v.lastWorkingDate) < d(v.noticeDate))
    throw new BusinessError("Last working date cannot be before the notice date.");
  if (v.summaryDismissal && v.exitType !== "TERMINATION")
    throw new BusinessError("Only a termination can be a summary dismissal.");
  // The notice owed is fixed now (contract term, else the org default) so a later policy edit
  // can't change a settlement that's already being prepared.
  const [contract, policy] = await Promise.all([
    db.employmentContract.findFirst({
      where: { organizationId: ctx.orgId, employeeId: v.employeeId, status: "ACTIVE" },
    }),
    getHrPolicy(ctx.orgId),
  ]);
  const rec = await db.exitRecord.create({
    data: {
      organizationId: ctx.orgId,
      employeeId: v.employeeId,
      exitType: v.exitType,
      noticeDate: d(v.noticeDate),
      lastWorkingDate: d(v.lastWorkingDate),
      reason: v.reason,
      reasonCategory: v.reasonCategory ?? null,
      summaryDismissal: v.summaryDismissal,
      noticePeriodDays: contract?.noticePeriodDays ?? policy.defaultNoticeDays,
      initiatedBy: ctx.name,
      initiatedByUserId: ctx.userId,
    },
  });
  await logAudit(ctx, {
    action: "EXIT_INITIATE",
    entity: "Employee",
    entityId: v.employeeId,
    newValue: exitAudit(rec),
  });
  return rec;
}

/** Approving an exit updates the employee's status/exitDate and seeds the clearance checklist. */
export async function approveExit(ctx: Ctx, id: string, remarks?: string, opts: { reason?: string } = {}) {
  assertCan(ctx, "hr.approve");
  const rec = await db.exitRecord.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!rec) throw new BusinessError("Exit record not found.");
  if (rec.status !== "PENDING") throw new BusinessError("Already decided.");
  const second = await assertMayApproveEntry(ctx, { makerUserId: rec.initiatedByUserId, makerName: rec.initiatedBy, permission: "hr.approve", reason: opts.reason, did: "started this exit" });
  return db.$transaction(async (tx) => {
    const updated = await tx.exitRecord.update({
      where: { id },
      data: { status: "APPROVED", approvedBy: ctx.name, approvedByUserId: ctx.userId, remarks: remarks ?? null, ...second },
    });
    const emp = await tx.employee.update({
      where: { id: rec.employeeId },
      data: {
        status: EXIT_TO_EMPLOYEE_STATUS[rec.exitType] as never,
        exitDate: rec.lastWorkingDate,
      },
    });
    await instantiateExitTasks(ctx, rec, emp, tx);
    await endActiveContract(tx, ctx.orgId, rec.employeeId, rec.lastWorkingDate, `Exit — ${rec.exitType.replace(/_/g, " ").toLowerCase()}`);
    // Leave that was still awaiting a decision can't be taken any more.
    await tx.leaveRequest.updateMany({
      where: { organizationId: ctx.orgId, employeeId: rec.employeeId, status: "PENDING" },
      data: { status: "CANCELLED" },
    });
    await logAudit(
      ctx,
      { action: "EXIT_APPROVE", entity: "Employee", entityId: rec.employeeId, newValue: { ...exitAudit(updated), approvedSingleHolder: updated.approvedSingleHolder } },
      tx,
    );
    return updated;
  });
}

export async function rejectExit(ctx: Ctx, id: string, remarks: string) {
  assertCan(ctx, "hr.approve");
  const rec = await db.exitRecord.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!rec) throw new BusinessError("Exit record not found.");
  if (rec.status !== "PENDING") throw new BusinessError("Already decided.");
  const updated = await db.exitRecord.update({
    where: { id },
    data: { status: "REJECTED", approvedBy: ctx.name, remarks },
  });
  await logAudit(ctx, {
    action: "EXIT_REJECT",
    entity: "Employee",
    entityId: rec.employeeId,
    newValue: exitAudit(updated),
  });
  return updated;
}

export async function completeExitTask(ctx: Ctx, id: string) {
  assertCan(ctx, "hr.manage");
  const task = await db.exitTask.findFirst({
    where: { id, organizationId: ctx.orgId },
    include: { exitRecord: true },
  });
  if (!task) throw new BusinessError("Clearance task not found.");
  if (task.documentTypeId) throw new BusinessError("This step is completed by its document: upload it for approval, or mark the step not applicable with a reason.");
  const updated = await db.exitTask.update({
    where: { id },
    data: { status: "DONE", completedBy: ctx.name, completedAt: new Date() },
  });
  await logAudit(ctx, {
    action: "EXIT_TASK_COMPLETE",
    entity: "Employee",
    entityId: task.exitRecord.employeeId,
    newValue: stepAudit(updated),
  });
  return updated;
}

/** Waives a checklist step that doesn't apply (e.g. no firearm issued) — a reason is mandatory. */
export async function markTaskNotApplicable(ctx: Ctx, kind: "onboarding" | "exit", id: string, reason: string) {
  assertCan(ctx, "hr.manage");
  if (!reason || reason.trim().length < 3) throw new BusinessError("Give a reason for waiving this step.");
  const notes = reason.trim();
  if (kind === "onboarding") {
    const task = await db.onboardingTask.findFirst({ where: { id, organizationId: ctx.orgId } });
    if (!task) throw new BusinessError("Onboarding task not found.");
    if (task.status !== "PENDING") throw new BusinessError("Only a pending step can be waived.");
    const updated = await db.onboardingTask.update({
      where: { id },
      data: { status: "NOT_APPLICABLE", completedBy: ctx.name, completedAt: new Date(), notes },
    });
    await logAudit(ctx, { action: "ONBOARDING_TASK_WAIVE", entity: "Employee", entityId: task.employeeId, newValue: stepAudit(updated) });
    return updated;
  }
  const task = await db.exitTask.findFirst({ where: { id, organizationId: ctx.orgId }, include: { exitRecord: true } });
  if (!task) throw new BusinessError("Clearance task not found.");
  if (task.status !== "PENDING") throw new BusinessError("Only a pending step can be waived.");
  const updated = await db.exitTask.update({
    where: { id },
    data: { status: "NOT_APPLICABLE", completedBy: ctx.name, completedAt: new Date(), notes },
  });
  await logAudit(ctx, { action: "EXIT_TASK_WAIVE", entity: "Employee", entityId: task.exitRecord.employeeId, newValue: stepAudit(updated) });
  return updated;
}

export const exitInterviewSchema = z.object({
  exitRecordId: z.string().min(1),
  interviewDate: z.string().min(10, "Interview date is required"),
  notes: z.string().trim().min(5, "Record what was discussed"),
  eligibleForRehire: z.boolean(),
  reasonCategory: exitSchema.shape.reasonCategory,
});

/** Records the exit interview, the rehire flag (which the recruitment module enforces) and ticks the clearance step. */
export async function recordExitInterview(ctx: Ctx, raw: z.input<typeof exitInterviewSchema>) {
  assertCan(ctx, "hr.manage");
  const v = exitInterviewSchema.parse(raw);
  const rec = await db.exitRecord.findFirst({ where: { id: v.exitRecordId, organizationId: ctx.orgId } });
  if (!rec) throw new BusinessError("Exit record not found.");
  if (rec.status === "REJECTED") throw new BusinessError("This exit was rejected.");
  return db.$transaction(async (tx) => {
    const updated = await tx.exitRecord.update({
      where: { id: rec.id },
      data: {
        exitInterviewDate: d(v.interviewDate),
        exitInterviewNotes: v.notes,
        exitInterviewBy: ctx.name,
        eligibleForRehire: v.eligibleForRehire,
        ...(v.reasonCategory ? { reasonCategory: v.reasonCategory } : {}),
      },
    });
    await tx.exitTask.updateMany({
      where: {
        exitRecordId: rec.id,
        status: "PENDING",
        taskName: { contains: "exit interview", mode: "insensitive" },
      },
      data: { status: "DONE", completedBy: ctx.name, completedAt: new Date() },
    });
    await logAudit(ctx, { action: "EXIT_INTERVIEW_RECORD", entity: "Employee", entityId: rec.employeeId, newValue: exitAudit(updated) }, tx);
    return updated;
  });
}

// ─────────────────────────────── Org chart ───────────────────────────────

export interface OrgNode {
  id: string;
  employeeNumber: string;
  name: string;
  categoryName: string;
  status: string;
  children: OrgNode[];
}

/** Builds the reporting-line tree from every active-ish employee's reportingManagerId. */
export async function orgChart(ctx: Ctx): Promise<{ tree: OrgNode[]; unassignedCount: number }> {
  const emps = await db.employee.findMany({
    where: { organizationId: ctx.orgId, status: { notIn: ["EXITED"] } },
    include: { category: true },
    orderBy: { employeeNumber: "asc" },
  });
  const nodes = new Map<string, OrgNode>(
    emps.map((e) => [
      e.id,
      {
        id: e.id,
        employeeNumber: e.employeeNumber,
        name: `${e.firstName} ${e.lastName}`,
        categoryName: e.category.name,
        status: e.status,
        children: [],
      },
    ]),
  );
  const roots: OrgNode[] = [];
  let unassignedCount = 0;
  for (const e of emps) {
    const node = nodes.get(e.id)!;
    if (e.reportingManagerId && nodes.has(e.reportingManagerId)) {
      nodes.get(e.reportingManagerId)!.children.push(node);
    } else {
      if (e.reportingManagerId) unassignedCount++; // manager set but exited/missing
      roots.push(node);
    }
  }
  return { tree: roots, unassignedCount };
}
