/**
 * The record of who looked at people's sensitive details. Writing it is part of showing them: each page that shows bank, tax or pension
 * identifiers, guarantors or next of kin, a payslip or a payment file calls `recordSensitiveAccess` before it renders. The entries go in the
 * organization's own audit log under the person's own name (and, for bureau staff working in a client, tagged with the bureau).
 */
import type { Ctx } from "@/lib/auth/context";
import { ACCESS_KINDS, DEDUPE_MINUTES, isRecordKind, SICKNESS_OPERATIONS, summariseAccess, type AccessKind, type SicknessOperation } from "@/lib/sensitive-access";
import { assertCan, db } from "./_base";
import { logAudit } from "./audit";

export const SENSITIVE_VIEW = "SENSITIVE_VIEW";
/** A refused attempt at a sickness record (legal governance, piece G5). */
export const SICKNESS_REFUSED = "SICKNESS_ACCESS_REFUSED";

export interface AccessTarget {
  kind: AccessKind;
  /** One person's details; leave out for a list, report or file. */
  employeeId?: string;
  /** For something that isn't a person: the report type, payroll run, or page; for a welfare, confidential or disciplinary case, a succession list or an improvement plan: the record's own id. */
  ref?: string;
  /** For those records: where the record lives (RelationsCase, PerformanceImprovementPlan). The log then names the record, never the employee. */
  entity?: string;
  /** Whose record it is: only so that reading your own is not recorded. Never written to the log. */
  subjectEmployeeId?: string;
  /** How many people's details were on the page. */
  count?: number;
  now?: Date;
}

/**
 * Notes that the signed-in person opened this. Looking at your own record isn't recorded, and opening the same thing again within a few
 * minutes is one entry. Not recording is not an option: if this fails, so does the page.
 */
export async function recordSensitiveAccess(ctx: Ctx, t: AccessTarget): Promise<void> {
  if (t.employeeId && t.employeeId === ctx.employeeId) return;
  if (t.subjectEmployeeId && t.subjectEmployeeId === ctx.employeeId) return;
  const entity = t.entity ?? (t.employeeId ? "Employee" : "SensitiveList");
  const entityId = t.employeeId ?? t.ref ?? null;
  const since = new Date((t.now ?? new Date()).getTime() - DEDUPE_MINUTES * 60_000);
  const recent = await db.auditLog.findFirst({
    where: { organizationId: ctx.orgId, userId: ctx.userId, action: SENSITIVE_VIEW, entity, entityId, createdAt: { gte: since }, newValue: { path: ["kind"], equals: t.kind } },
    select: { id: true },
  });
  if (recent) return;
  // an outsourced reader is marked, so the people who read the log can look at them first
  const reader = await db.user.findUnique({ where: { id: ctx.userId }, select: { external: true } });
  await logAudit(ctx, { action: SENSITIVE_VIEW, entity, entityId, newValue: { kind: t.kind, ...(t.count !== undefined ? { count: t.count } : {}), ...(reader?.external ? { external: true } : {}) } });
}

/**
 * Notes that someone tried to do something to a sickness record that they may not, BEFORE the refusal is raised, so the attempt is kept even though the request fails. Logged by the record's reference (a spell's own id, when it is one of this company's) or by
 * the kind of attempt, NEVER by the person it was about, so the log cannot reveal that a named person has a spell. Repeating the same attempt within a few minutes is one entry.
 */
export async function recordSicknessRefusal(ctx: Ctx, t: { operation: SicknessOperation; spellId?: string }): Promise<void> {
  if (!(SICKNESS_OPERATIONS as readonly string[]).includes(t.operation)) return;
  // an id typed into a request is logged only when it is really a spell of this company: never arbitrary text
  const known = t.spellId ? await db.sickSpell.findFirst({ where: { id: t.spellId, organizationId: ctx.orgId }, select: { id: true } }) : null;
  const entity = known ? "SickSpell" : "SensitiveList";
  const entityId = known ? known.id : `sickness-${t.operation}`;
  const since = new Date(Date.now() - DEDUPE_MINUTES * 60_000);
  const recent = await db.auditLog.findFirst({ where: { organizationId: ctx.orgId, userId: ctx.userId, action: SICKNESS_REFUSED, entity, entityId, createdAt: { gte: since }, newValue: { path: ["operation"], equals: t.operation } }, select: { id: true } });
  if (recent) return;
  await logAudit(ctx, { action: SICKNESS_REFUSED, entity, entityId, newValue: { operation: t.operation } });
}

/** Who looked at what over the last `days` days, newest first, with a summary per person. For auditors and administrators. */
export async function sensitiveAccessLog(ctx: Ctx, f: { days?: number; userId?: string; kind?: string } = {}) {
  assertCan(ctx, "audit.view");
  const days = f.days ?? 30;
  const since = new Date(Date.now() - days * 86_400_000);
  const kind = (ACCESS_KINDS as readonly string[]).includes(f.kind ?? "") ? (f.kind as AccessKind) : undefined;
  const rows = await db.auditLog.findMany({
    where: {
      organizationId: ctx.orgId,
      action: SENSITIVE_VIEW,
      createdAt: { gte: since },
      ...(f.userId ? { userId: f.userId } : {}),
      ...(kind ? { newValue: { path: ["kind"], equals: kind } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 1000,
  });
  // the refused attempts at sickness records, in the same window and for the same person if one is chosen (legal governance, piece G5): the operation and a reference, never the person it was about
  const refusedRows = await db.auditLog.findMany({ where: { organizationId: ctx.orgId, action: SICKNESS_REFUSED, createdAt: { gte: since }, ...(f.userId ? { userId: f.userId } : {}) }, orderBy: { createdAt: "desc" }, take: 500 });
  const refusals = refusedRows.map((r) => ({
    id: r.id,
    at: r.createdAt,
    userId: r.userId,
    userName: r.userName,
    operation: ((r.newValue ?? {}) as { operation?: SicknessOperation }).operation ?? "record",
    reference: r.entity === "SickSpell" && r.entityId ? `Sickness record ${r.entityId.slice(-6)}` : null,
  }));
  const employeeIds = [...new Set(rows.filter((r) => r.entity === "Employee" && r.entityId).map((r) => r.entityId!))];
  const people = employeeIds.length
    ? await db.employee.findMany({ where: { id: { in: employeeIds }, organizationId: ctx.orgId }, select: { id: true, employeeNumber: true, firstName: true, lastName: true } })
    : [];
  const names = new Map(people.map((p) => [p.id, `${p.employeeNumber} ${p.firstName} ${p.lastName}`]));
  // a welfare, confidential or disciplinary case is shown by its case number, an improvement plan by a short reference: never by the employee, so the log cannot reveal who has one
  const caseIds = [...new Set(rows.filter((r) => r.entity === "RelationsCase" && r.entityId).map((r) => r.entityId!))];
  const cases = caseIds.length ? await db.relationsCase.findMany({ where: { id: { in: caseIds }, organizationId: ctx.orgId }, select: { id: true, caseNumber: true } }) : [];
  const caseNumbers = new Map(cases.map((c) => [c.id, c.caseNumber]));
  // a data export is shown by its request number, never by the employee it is about
  const requestIds = [...new Set(rows.filter((r) => r.entity === "DataAccessRequest" && r.entityId).map((r) => r.entityId!))];
  const requests = requestIds.length ? await db.dataAccessRequest.findMany({ where: { id: { in: requestIds }, organizationId: ctx.orgId }, select: { id: true, requestNumber: true } }) : [];
  const requestNumbers = new Map(requests.map((q) => [q.id, q.requestNumber]));
  // an assessment read is shown by the candidate's or the requisition's number, never by a name
  const candidateIds = [...new Set(rows.filter((r) => r.entity === "Candidate" && r.entityId).map((r) => r.entityId!))];
  const candidatesRead = candidateIds.length ? await db.candidate.findMany({ where: { id: { in: candidateIds }, organizationId: ctx.orgId }, select: { id: true, candidateNumber: true } }) : [];
  const candidateNumbers = new Map(candidatesRead.map((c) => [c.id, c.candidateNumber]));
  const requisitionIds = [...new Set(rows.filter((r) => r.entity === "JobRequisition" && r.entityId).map((r) => r.entityId!))];
  const requisitionsRead = requisitionIds.length ? await db.jobRequisition.findMany({ where: { id: { in: requisitionIds }, organizationId: ctx.orgId }, select: { id: true, requisitionNumber: true } }) : [];
  const requisitionNumbers = new Map(requisitionsRead.map((q) => [q.id, q.requisitionNumber]));
  // an enquiry to HR is shown by its number, never by the employee who asked it
  const enquiryIds = [...new Set(rows.filter((r) => r.entity === "HrEnquiry" && r.entityId).map((r) => r.entityId!))];
  const enquiriesRead = enquiryIds.length ? await db.hrEnquiry.findMany({ where: { id: { in: enquiryIds }, organizationId: ctx.orgId }, select: { id: true, number: true } }) : [];
  const enquiryNumbers = new Map(enquiriesRead.map((q) => [q.id, q.number]));
  const entries = rows.map((r) => {
    const v = (r.newValue ?? {}) as { kind?: AccessKind; count?: number; external?: boolean };
    const bureau = (r.metadata as { bureau?: string } | null)?.bureau ?? null;
    return {
      id: r.id,
      at: r.createdAt,
      userId: r.userId,
      userName: r.userName,
      kind: (v.kind ?? "IDENTIFIERS") as AccessKind,
      employeeId: r.entity === "Employee" ? r.entityId : null,
      employee: r.entity === "Employee" && r.entityId ? names.get(r.entityId) ?? "Removed employee" : null,
      ref: r.entity === "SensitiveList" ? r.entityId : null,
      // the record itself: its case number, a short plan or sanction reference, or a data request's number
      reference:
        r.entity === "RelationsCase" && r.entityId
          ? (caseNumbers.get(r.entityId) ?? "Removed case")
          : r.entity === "PerformanceImprovementPlan" && r.entityId
            ? `Plan ${r.entityId.slice(-6)}`
            : r.entity === "DataAccessRequest" && r.entityId
              ? (requestNumbers.get(r.entityId) ?? "Removed request")
              : r.entity === "DisciplinaryRecord" && r.entityId
                ? `Sanction ${r.entityId.slice(-6)}`
                : r.entity === "Candidate" && r.entityId
                  ? (candidateNumbers.get(r.entityId) ?? "Removed candidate")
                  : r.entity === "JobRequisition" && r.entityId
                    ? `Comparison for ${requisitionNumbers.get(r.entityId) ?? "a removed requisition"}`
                    : r.entity === "HrEnquiry" && r.entityId
                      ? (enquiryNumbers.get(r.entityId) ?? "Removed enquiry")
                      : null,
      recordId: r.entity === "RelationsCase" || r.entity === "PerformanceImprovementPlan" || r.entity === "DataAccessRequest" || r.entity === "DisciplinaryRecord" || r.entity === "Candidate" || r.entity === "JobRequisition" || r.entity === "HrEnquiry" ? r.entityId : null,
      count: v.count ?? null,
      external: !!v.external,
      fromBureau: !!bureau,
    };
  });
  const summary = summariseAccess(
    entries.map((e) => ({ userId: e.userId, userName: e.userName, employeeId: e.employeeId, kind: e.kind, at: e.at, ref: e.recordId, list: isRecordKind(e.kind) && e.count !== null, external: e.external })),
  );
  return { days, entries, refusals, summary, truncated: rows.length === 1000 };
}
