/**
 * Data subject access requests (the right to a copy of the personal data held on you — NDPA, GDPR).
 *
 * HR logs a request, checks the person's identity, then generates an export; the register tracks who asked,
 * the deadline (HR policy: days from receipt), who answered and a checksum of what was handed over. The
 * export is built on demand and never stored. Employees can also download their own data at any time.
 *
 * What goes in: everything held about the person, in plain language. What stays out is listed in the file:
 * interviewers' free-text feedback, confidential investigation records, other people's contact details,
 * and system logs.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { Ctx } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { d, iso } from "@/lib/dates";
import { dueDateFor, dueState, daysLeft, WITHHELD_NOTES } from "@/lib/data-requests";
import { num } from "@/lib/money";
import { hoursOf } from "@/lib/payroll/hourly-report";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";
import { getHrPolicy, todayUtc } from "./hr-policy";
import { outstandingKitValue } from "./inventory";
import { nextNumber } from "./numbering";
import { recordSensitiveAccess } from "./sensitive-access";

const opt = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined));

const dt = (v: Date | null | undefined) => (v ? iso(v) : null);
const money = (v: unknown) => (v === null || v === undefined ? null : num(v));
/** A clock time as Nigerian wall-clock time, "2026-11-20 19:00". */
const wat = (v: Date) => new Date(v.getTime() + 3_600_000).toISOString().slice(0, 16).replace("T", " ");
const words = (s: string | null | undefined) => (s ? s.replace(/_/g, " ").toLowerCase() : null);

export interface DataSection {
  title: string;
  records: Array<Record<string, unknown>>;
}
export interface EmployeeDataExport {
  generatedOn: string;
  subject: { employeeNumber: string; name: string };
  note: string;
  withheld: readonly string[];
  sections: Record<string, DataSection>;
}

/**
 * Everything held about one employee, with no permission check — callers (HR, or the employee for
 * themselves) decide who may ask. Names and plain values, not internal ids.
 */
export async function compileEmployeeData(orgId: string, employeeId: string): Promise<EmployeeDataExport> {
  const e = await db.employee.findFirst({
    where: { id: employeeId, organizationId: orgId },
    include: { category: true, department: true, reportingManager: { select: { employeeNumber: true, firstName: true, lastName: true } } },
  });
  if (!e) throw new BusinessError("Employee not found.");
  const where = { organizationId: orgId, employeeId };
  // the probation workflow: the manager's recommendation and reasons, HR's review note, the feedback written for the employee and their response
  const probationReviews = await db.probationReview.findMany({ where, orderBy: [{ round: "asc" }, { id: "asc" }] });

  const [contracts, exits, settlements, onboarding, deployments, movements, attendance, payslips, loans, leave, training, documents, discipline, cases, contacts, guarantors, appraisals, acks, letters, changes, candidate, kit, plans, probationDecisions, feedback, trainingEnrolments, trainingNeeds, recognition, trainingEvaluations, trainingRequests, skillAssessments, surveyParticipation, promotions, trainingEffectiveness, timeEntries] =
    await Promise.all([
      db.employmentContract.findMany({ where, orderBy: { startDate: "asc" } }),
      db.exitRecord.findMany({ where, orderBy: { createdAt: "asc" } }),
      db.exitSettlement.findMany({ where, orderBy: { createdAt: "asc" } }),
      db.onboardingTask.findMany({ where, orderBy: { sortOrder: "asc" } }),
      db.deployment.findMany({ where, include: { client: { select: { name: true } }, beat: { select: { name: true } } }, orderBy: { startDate: "asc" } }),
      db.staffMovement.findMany({ where, include: { fromClient: { select: { name: true } }, toClient: { select: { name: true } }, fromBeat: { select: { name: true } }, toBeat: { select: { name: true } } }, orderBy: { effectiveDate: "asc" } }),
      db.workRegister.aggregate({ where, _count: true, _min: { date: true }, _max: { date: true } }),
      db.payrollRecord.findMany({ where, include: { run: { select: { type: true, runNumber: true, period: { select: { name: true, year: true, month: true } } } } }, orderBy: [{ run: { period: { year: "asc" } } }, { run: { period: { month: "asc" } } }] }),
      db.staffLoan.findMany({ where, orderBy: { createdAt: "asc" } }),
      db.leaveRequest.findMany({ where, orderBy: { startDate: "asc" } }),
      db.employeeTraining.findMany({ where, orderBy: { issueDate: "asc" } }),
      db.employeeDocument.findMany({ where, orderBy: { createdAt: "asc" } }),
      db.disciplinaryRecord.findMany({ where: { ...where, status: "APPROVED" }, orderBy: { incidentDate: "asc" } }),
      db.relationsCase.findMany({ where, orderBy: { openedAt: "asc" } }),
      db.employeeContact.findMany({ where, orderBy: [{ kind: "asc" }, { createdAt: "asc" }] }),
      db.employeeGuarantor.findMany({ where, orderBy: { createdAt: "asc" } }),
      db.appraisal.findMany({ where: { ...where, status: { in: ["APPROVED", "ACKNOWLEDGED"] } }, include: { cycle: true, ratings: { orderBy: { sortOrder: "asc" } } }, orderBy: { createdAt: "asc" } }),
      db.policyAcknowledgement.findMany({ where, include: { version: { include: { policy: { select: { title: true } } } } }, orderBy: { acknowledgedAt: "asc" } }),
      db.generatedLetter.findMany({ where, orderBy: { createdAt: "asc" } }),
      db.employeeChangeRequest.findMany({ where, orderBy: { createdAt: "asc" } }),
      db.candidate.findFirst({ where: { organizationId: orgId, employeeId }, include: { interviews: { orderBy: { round: "asc" } }, offers: { orderBy: { createdAt: "asc" } } } }),
      outstandingKitValue(orgId, employeeId),
      // a performance improvement plan, once started: what the employee's own page shows (never a draft or an outcome not yet approved)
      db.performanceImprovementPlan.findMany({
        where: { ...where, status: { notIn: ["DRAFT", "AWAITING_APPROVAL"] }, NOT: { status: "WITHDRAWN", activatedAt: null } },
        include: { objectives: { orderBy: { sortOrder: "asc" } }, reviews: { orderBy: [{ reviewedOn: "asc" }, { createdAt: "asc" }], include: { assessments: true } } },
        orderBy: { createdAt: "asc" },
      }),
      // decisions about their probation (confirm, extend or fail), with the reason recorded
      db.probationDecision.findMany({ where, orderBy: [{ decidedAt: "asc" }, { id: "asc" }] }),
      // feedback recorded about them (never an entry voided as a mistake)
      db.performanceFeedback.findMany({ where: { ...where, voidedAt: null }, orderBy: [{ relatesOn: "asc" }, { createdAt: "asc" }] }),
      // training sessions they were enrolled in, and whether they attended
      db.trainingEnrolment.findMany({ where, include: { session: { include: { programme: { select: { name: true } } } } }, orderBy: { createdAt: "asc" } }),
      // training needs recorded about them
      db.trainingNeed.findMany({ where, orderBy: { createdAt: "asc" } }),
      // recognition awards they have received (never a nomination still being considered, which they have not been told about)
      db.recognitionAward.findMany({ where: { ...where, status: "APPROVED" }, include: { type: { select: { name: true } } }, orderBy: { awardedOn: "asc" } }),
      // training evaluations: their own answers and the manager's evaluation of them (never anyone else's answer)
      db.trainingEvaluation.findMany({ where: { enrolment: { employeeId: where.employeeId }, organizationId: where.organizationId }, select: { kind: true, rating: true, contentRating: true, facilitatorRating: true, deliveryRating: true, comment: true, byName: true, createdAt: true, enrolment: { select: { session: { select: { sessionDate: true, programme: { select: { name: true } } } } } } }, orderBy: { createdAt: "asc" } }),
      // training requests that were accepted (never one declined, withdrawn or still being considered, which they have not been told about)
      db.trainingRequest.findMany({ where: { ...where, status: "ACCEPTED" }, select: { courseName: true, reason: true, requestedAt: true }, orderBy: { requestedAt: "asc" } }),
      // their skill assessments: the employee reads all of it (the level, who assessed, when and the comment)
      db.skillAssessment.findMany({ where, select: { level: true, comment: true, assessedOn: true, assessedBy: true, skill: { select: { name: true } } }, orderBy: { assessedOn: "asc" } }),
      // the surveys they took part in and the day: never an answer (an answer carries no person, so it cannot be in their copy)
      db.surveyAccessCode.findMany({ where: { ...where, status: "USED" }, select: { usedOn: true, survey: { select: { title: true } } }, orderBy: { usedOn: "asc" } }),
      // promotions decided for them (approved or applied); never a proposal still being considered or declined, which they have not been told about. Succession is never included.
      db.promotionProposal.findMany({ where: { ...where, status: { in: ["APPROVED", "APPLIED"] } }, include: { fromCategory: { select: { name: true } }, toCategory: { select: { name: true } } }, orderBy: { proposedAt: "asc" } }),
      // the manager's effectiveness answers about them (stage 3 of the training evaluation), read by the employee as they read the application evaluation
      db.trainingEffectiveness.findMany({
        where: { organizationId: where.organizationId, enrolment: { employeeId: where.employeeId } },
        select: { outcome: true, comment: true, byName: true, createdAt: true, enrolment: { select: { session: { select: { sessionDate: true, programme: { select: { name: true } } } } } } },
        orderBy: { createdAt: "asc" },
      }),
      // their hourly shifts (hourly pay, phase 3): the site, the clock times in Nigerian time, the status and the approved hours. Never the words typed about a shift (a rejection note, a correction reason).
      db.timeEntry.findMany({ where, select: { clockIn: true, clockOut: true, status: true, payableMinutes: true, beat: { select: { name: true } } }, orderBy: { clockIn: "asc" } }),
    ]);

  // their spells of sickness (legal governance, piece G5): the dates, the working days, the status and the reference of the certificate; never the words HR typed when it rejected or cancelled one (the system holds no diagnosis)
  const sickSpells = await db.sickSpell.findMany({ where, select: { startDate: true, endDate: true, workingDays: true, status: true, certificateDocumentId: true }, orderBy: [{ startDate: "asc" }, { id: "asc" }] });

  // a reconsideration of a failed probation, once it is in effect: what they were told (the statement and the conditions) and their response; never what the supervisor or HR wrote
  const reconsiderations = await db.probationReconsideration.findMany({
    where: { ...where, status: "EFFECTIVE" },
    select: { statement: true, communicatedAt: true, newEndDate: true, responseAgreed: true, responseText: true, respondedAt: true, expectations: { select: { measure: true, target: true, reviewOn: true }, orderBy: { sortOrder: "asc" } } },
    orderBy: { communicatedAt: "asc" },
  });
  // enquiries they put to HR, with the replies: their own words and what HR answered
  const enquiries = await db.hrEnquiry.findMany({ where, include: { messages: { orderBy: { createdAt: "asc" } } }, orderBy: { createdAt: "asc" } });
  const confidential = cases.filter((c) => c.confidential).length;
  const sections: Record<string, DataSection> = {
    profile: {
      title: "Your personal and employment details",
      records: [
        {
          employeeNumber: e.employeeNumber,
          firstName: e.firstName,
          middleName: e.middleName,
          lastName: e.lastName,
          gender: words(e.gender),
          dateOfBirth: dt(e.dateOfBirth),
          phone: e.phone,
          email: e.email,
          address: e.address,
          employmentDate: dt(e.employmentDate),
          exitDate: dt(e.exitDate),
          status: words(e.status),
          category: e.category.name,
          department: e.department?.name ?? null,
          reportsTo: e.reportingManager ? `${e.reportingManager.employeeNumber} ${e.reportingManager.firstName} ${e.reportingManager.lastName}` : null,
          bankName: e.bankName,
          accountNumber: e.accountNumber,
          accountName: e.accountName,
          taxId: e.taxId,
          stateOfResidence: e.stateOfResidence,
          nhfContributes: e.nhfContributes,
          nhfOptedInOn: dt(e.nhfOptedInOn),
          pensionPin: e.pensionPin,
          pfa: e.pfa,
          declaredAnnualRent: money(e.annualRent),
          recordCreated: dt(e.createdAt),
        },
      ],
    },
    contracts: {
      title: "Employment contracts",
      records: contracts.map((c) => ({ contractNumber: c.contractNumber, type: words(c.type), jobTitle: c.jobTitle, startDate: dt(c.startDate), endDate: dt(c.endDate), status: words(c.status), probationMonths: c.probationMonths, probationEnds: dt(c.probationEndDate), probationOutcome: words(c.probationOutcome), noticePeriodDays: c.noticePeriodDays, signed: dt(c.signedDate) })),
    },
    onboarding: { title: "Onboarding checklist", records: onboarding.map((t) => ({ step: t.taskName, status: words(t.status), completedOn: dt(t.completedAt), notes: t.notes })) },
    assignments: {
      title: "Where you have been posted",
      records: [
        ...deployments.map((x) => ({ kind: "posting", client: x.client.name, location: x.beat.name, shift: words(x.shift), from: dt(x.startDate), to: dt(x.endDate), status: words(x.status) })),
        ...movements.map((m) => ({ kind: "movement", type: words(m.movementType), from: [m.fromClient?.name, m.fromBeat?.name].filter(Boolean).join(" — ") || null, to: `${m.toClient.name} — ${m.toBeat.name}`, effective: dt(m.effectiveDate), status: words(m.status), reason: m.reason, approvedBySoleHolderBecause: m.approvedSingleReason })),
      ],
    },
    attendance: {
      title: "Attendance records (summary — the day-by-day register is available on request)",
      records: attendance._count ? [{ daysRecorded: attendance._count, firstDay: dt(attendance._min.date), lastDay: dt(attendance._max.date) }] : [],
    },
    hourlyShifts: {
      title: "Hourly shifts (clock-in and clock-out times, Nigerian time)",
      records: timeEntries.map((x) => ({ site: x.beat.name, clockIn: wat(x.clockIn), clockOut: x.clockOut ? wat(x.clockOut) : "not entered", status: words(x.status), approvedHours: x.status === "APPROVED" && x.payableMinutes !== null ? hoursOf(x.payableMinutes) : null })),
    },
    pay: {
      title: "Payslips",
      records: payslips.map((p) => ({
        period: p.run.period.name,
        run: p.run.type === "REGULAR" ? "regular" : `supplementary ${p.run.runNumber}`,
        daysWorked: num(p.daysWorked),
        overtimeHours: num(p.overtimeHours),
        monthlyGross: money(p.monthlyGross),
        totalEarnings: money(p.totalEarnings),
        paye: money(p.paye),
        employeePension: money(p.employeePension),
        otherDeductions: money(p.otherDeductions),
        netPay: money(p.netPay),
        bankAccountPaidTo: p.accountNumber,
      })),
    },
    loans: { title: "Staff loans and advances", records: loans.map((l) => ({ loanNumber: l.loanNumber, type: words(l.type), principal: money(l.principal), instalments: l.installmentCount, instalmentAmount: money(l.installmentAmount), status: words(l.status), paidOutOn: dt(l.disbursedOn), reason: l.reason, writtenOff: money(l.writtenOffAmount) })) },
    leave: { title: "Leave", records: leave.map((l) => ({ from: dt(l.startDate), to: dt(l.endDate), workingDays: l.workingDays, status: words(l.status), reason: l.reason, approvedBySoleHolderBecause: l.approvedSingleReason })) },
    sickness: { title: "Sickness (paid sick leave)", records: sickSpells.map((x) => ({ from: dt(x.startDate), to: dt(x.endDate), workingDays: x.workingDays, status: words(x.status), certificate: x.certificateDocumentId })) },
    training: { title: "Training and certificates", records: training.map((t) => ({ course: t.courseName, provider: t.provider, certificateNumber: t.certificateNumber, issued: dt(t.issueDate), expires: dt(t.expiryDate), status: words(t.status) })) },
    documents: { title: "Documents on file (descriptions only — the files themselves are available on request)", records: documents.map((x) => ({ type: words(x.documentType), number: x.documentNumber, issued: dt(x.issueDate), expires: dt(x.expiryDate), reference: x.fileReference, notes: x.notes })) },
    conduct: {
      title: "Disciplinary records and employee-relations cases",
      records: [
        ...discipline.map((r) => ({ kind: "disciplinary record", type: words(r.type), incidentDate: dt(r.incidentDate), description: r.description, actionTaken: r.actionTaken, remarks: r.remarks, approvedBySoleHolderBecause: r.approvedSingleReason })),
        ...cases.filter((c) => !c.confidential).map((c) => ({ kind: "case", caseNumber: c.caseNumber, type: words(c.type), opened: dt(c.openedAt), summary: c.summary, status: words(c.status), outcome: words(c.outcome), resolution: c.resolution, closedBySoleHolderBecause: c.closedSingleReason })),
        ...(confidential ? [{ kind: "confidential case", note: `${confidential} confidential case(s) are held and withheld from this copy.` }] : []),
      ],
    },
    contacts: {
      title: "People you've told us about",
      records: [
        ...contacts.map((c) => ({ role: words(c.kind), name: c.fullName, relationship: c.relationship, phone: c.phone, email: c.email, address: c.address, dateOfBirth: dt(c.dateOfBirth), isMainContact: c.isPrimary, receivesBenefits: c.isBeneficiary, benefitSharePercent: c.benefitSharePct })),
        ...guarantors.map((g) => ({ role: "guarantor", name: g.fullName, relationship: g.relationship, status: words(g.status) })),
      ],
    },
    appraisals: {
      title: "Appraisals (once signed off)",
      records: appraisals.map((a) => ({
        review: a.cycle.name,
        period: `${iso(a.cycle.periodStart)} to ${iso(a.cycle.periodEnd)}`,
        score: a.overallScore ? num(a.overallScore) : null,
        rating: a.overallBand,
        recommendation: words(a.recommendation),
        strengths: a.strengths,
        areasToImprove: a.improvements,
        goals: a.goals,
        reviewerComment: a.reviewerComment,
        yourOwnComment: a.employeeSelfComment,
        yourResponse: a.acknowledgedAt ? (a.employeeAgreed ? "agreed" : "disagreed") : null,
        yourResponseComment: a.employeeResponse,
        criteria: a.ratings.map((r) => ({ criterion: r.criterionName, yourRating: r.selfRating, reviewerRating: r.rating, comment: r.comment })),
      })),
    },
    improvementPlans: {
      title: "Performance improvement plans (once started)",
      records: plans.map((p) => {
        const latest = new Map<string, string>();
        for (const r of p.reviews) for (const a of r.assessments) latest.set(a.objectiveId, a.result);
        return {
          period: `${iso(p.startDate)} to ${iso(p.endDate)}`,
          status: words(p.status),
          reviewedWith: p.ownerName,
          concerns: p.concerns,
          outcome: p.status === "CLOSED" ? words(p.outcome) : null,
          yourResponse: p.acknowledgedAt ? (p.employeeAgreed ? "agreed" : "disagreed") : null,
          yourResponseComment: p.employeeResponse,
          objectives: p.objectives.map((o) => ({ gap: o.gap, target: o.target, support: o.support, dueOn: dt(o.dueDate), resultSoFar: words(latest.get(o.id) ?? "OPEN") })),
          reviews: p.reviews.map((r) => ({ date: dt(r.reviewedOn), summary: r.summary, yourComment: r.employeeComment })),
        };
      }),
    },
    probationDecisions: {
      title: "Decisions about your probation",
      records: probationDecisions.map((x) => ({ decision: words(x.decision), decidedOn: dt(x.decidedAt), reason: x.note, extendedByMonths: x.extensionMonths, effectiveFrom: dt(x.effectiveDate), toldToYouOn: dt(x.informedAt) })),
    },
    probationReviews: {
      title: "The review of your probation: your manager's recommendation, HR's review, the feedback written for you and your response",
      records: probationReviews.map((x) => ({ round: x.round, recommendation: words(x.recommendation), recommendedOn: dt(x.recommendedAt), managersReasons: x.recommendationNote, hrReviewedOn: dt(x.reviewedAt), hrNote: x.reviewNote, stage: words(x.status), feedbackForYou: x.feedbackText, yourResponse: x.responseText, youAgreed: x.responseAgreed, respondedOn: dt(x.respondedAt) })),
    },
    trainingEvaluations: {
      title: "Your answers about courses, and your manager's evaluations of your training",
      records: trainingEvaluations.map((x) => ({ about: x.enrolment.session.programme.name, courseDate: dt(x.enrolment.session.sessionDate), givenBy: x.kind === "MANAGER" ? x.byName : "you", rating: x.rating, content: x.contentRating, facilitator: x.facilitatorRating, delivery: x.deliveryRating, comment: x.comment })),
    },
    trainingEffectiveness: {
      title: "Your manager's evaluation of whether training improved your work",
      records: trainingEffectiveness.map((x) => ({ about: x.enrolment.session.programme.name, courseDate: dt(x.enrolment.session.sessionDate), givenBy: x.byName, outcome: words(x.outcome), comment: x.comment })),
    },
    trainingRequests: {
      title: "Training requested for you (accepted requests)",
      records: trainingRequests.map((x) => ({ course: x.courseName, requestedOn: dt(x.requestedAt), reason: x.reason })),
    },
    surveys: {
      title: "Surveys you took part in",
      records: surveyParticipation.map((x) => ({ survey: x.survey.title, tookPartOn: dt(x.usedOn) })),
    },
    skillAssessments: {
      title: "Your skill assessments",
      records: skillAssessments.map((x) => ({ skill: x.skill.name, level: x.level, assessedOn: dt(x.assessedOn), assessedBy: x.assessedBy, comment: x.comment })),
    },
    promotions: {
      title: "Promotions decided for you",
      records: promotions.map((x) => ({ from: x.fromCategory.name, to: x.toCategory.name, status: x.status, intendedOn: dt(x.intendedOn), appliedOn: dt(x.appliedAt), reason: x.reason })),
    },
    recognition: {
      title: "Recognition awards you have received",
      records: recognition.map((x) => ({ award: x.type.name, awardedOn: dt(x.awardedOn), citation: x.citation, agreedToBeShownOnTheBoard: x.announceAgreed })),
    },
    trainingEnrolments: {
      title: "Training sessions you were enrolled in",
      records: trainingEnrolments.map((x) => ({ course: x.session.programme.name, sessionDate: dt(x.session.sessionDate), sessionStatus: words(x.session.status), result: words(x.status), reasonNotAttended: x.absenceReason, markedOn: dt(x.markedAt) })),
    },
    trainingNeeds: {
      title: "Training needs recorded about you",
      records: trainingNeeds.map((x) => ({ course: x.courseName, why: words(x.source), note: x.note, priority: words(x.priority), dueBy: dt(x.dueBy), status: words(x.status), reasonDropped: x.droppedReason })),
    },
    probationReconsiderations: {
      title: "The reconsideration of your probation: what you were told, the conditions and your response",
      records: reconsiderations.map((x) => ({ toldOn: dt(x.communicatedAt), newReviewDate: dt(x.newEndDate), statement: x.statement, conditions: x.expectations.map((e) => ({ measure: e.measure, target: e.target, reviewedOn: dt(e.reviewOn) })), yourResponse: x.responseAgreed === null ? null : { agreed: x.responseAgreed, text: x.responseText, on: dt(x.respondedAt) } })),
    },
    feedback: {
      title: "Feedback recorded about you",
      records: feedback.map((f) => ({ date: dt(f.relatesOn), kind: words(f.kind), from: f.authorName, text: f.body, yourReply: f.employeeReply })),
    },
    hrEnquiries: {
      title: "Your enquiries to HR, and the replies",
      records: enquiries.map((q) => ({ reference: q.number, category: words(q.category), subject: q.subject, raisedOn: dt(q.createdAt), status: words(q.status), closedOn: dt(q.closedAt), messages: q.messages.map((m) => ({ from: m.side === "HR" ? "HR" : "you", on: dt(m.createdAt), text: m.body })) })),
    },
    policies: { title: "Policies you have acknowledged", records: acks.map((a) => ({ policy: a.version.policy.title, version: a.version.version, acknowledgedOn: dt(a.acknowledgedAt), how: a.method === "RECORDED" ? "paper sign-off recorded by HR" : "by you" })) },
    letters: { title: "Letters issued to you", records: letters.map((l) => ({ reference: l.referenceNumber, type: words(l.type), subject: l.subject, issuedOn: dt(l.createdAt), text: l.body })) },
    changes: { title: "Requests to change your bank, tax or pension details", records: changes.map((c) => ({ details: words(c.kind), requestedOn: dt(c.createdAt), requestedBy: c.requestedBy, reason: c.reason, status: words(c.status), decidedBy: c.decidedBy, decidedOn: dt(c.decidedAt) })) },
    exits: {
      title: "Leaving the company",
      records: [
        ...exits.map((x) => ({ kind: "exit", type: words(x.exitType), noticeDate: dt(x.noticeDate), lastWorkingDay: dt(x.lastWorkingDate), reason: x.reason, status: words(x.status), exitInterviewNotes: x.exitInterviewNotes, approvedBySoleHolderBecause: x.approvedSingleReason })),
        ...settlements.map((s) => ({ kind: "final settlement", number: s.settlementNumber, status: words(s.status), totalEarnings: money(s.grossEarnings), totalDeductions: money(s.totalDeductions), netSettlement: money(s.netSettlement) })),
      ],
    },
    uniformAndKit: { title: "Uniform and equipment issued to you and not yet returned", records: kit.rows.filter((r) => r.outstanding > 0).map((r) => ({ item: r.item.name, quantity: r.outstanding })) },
    recruitment: {
      title: "Your job application",
      records: candidate
        ? [
            {
              candidateNumber: candidate.candidateNumber,
              appliedOn: dt(candidate.createdAt),
              source: words(candidate.source),
              stage: words(candidate.stage),
              phone: candidate.phone,
              email: candidate.email,
              cvReference: candidate.resumeReference,
              interviews: candidate.interviews.map((i) => ({ round: i.round, date: dt(i.scheduledAt), mode: i.mode, score: i.score, recommendation: words(i.recommendation) })),
              offers: candidate.offers.map((o) => ({ offerNumber: o.offerNumber, jobTitle: o.jobTitle, monthlyGross: money(o.monthlyGross), status: words(o.status) })),
            },
          ]
        : [],
    },
  };

  return {
    generatedOn: iso(new Date()),
    subject: { employeeNumber: e.employeeNumber, name: [e.firstName, e.middleName, e.lastName].filter(Boolean).join(" ") },
    note: "A copy of the personal data this company holds about you. Free-text items are shown as recorded. If anything is wrong or missing, tell HR.",
    withheld: WITHHELD_NOTES,
    sections,
  };
}

/** The file as bytes, a checksum of it, and how many records each section held. */
export function packageExport(data: EmployeeDataExport) {
  const text = JSON.stringify(data, null, 2);
  return {
    text,
    checksum: createHash("sha256").update(text).digest("hex"),
    sections: Object.fromEntries(Object.entries(data.sections).map(([k, s]) => [k, s.records.length])),
  };
}

// ───────────────────────────── The employee's own copy ─────────────────────────────

/** An employee downloads their own data. Needs nothing but being signed in as that employee. */
export async function exportMyData(ctx: Ctx) {
  if (!ctx.employeeId) throw new BusinessError("Your login isn't linked to an employee record, so there is no data held against it to export.");
  const data = await compileEmployeeData(ctx.orgId, ctx.employeeId);
  const pkg = packageExport(data);
  await logAudit(ctx, { action: "DATA_EXPORT_SELF", entity: "Employee", entityId: ctx.employeeId, newValue: { checksum: pkg.checksum, sections: pkg.sections } });
  return { ...pkg, data };
}

// ───────────────────────────── The request register ─────────────────────────────

export const requestSchema = z.object({
  employeeId: z.string().min(1, "Choose the employee"),
  requesterName: z.string().trim().min(2, "Who made the request?"),
  channel: opt,
  receivedOn: z.string().min(10, "When was it received?"),
});

export async function openRequest(ctx: Ctx, raw: z.input<typeof requestSchema>) {
  assertCan(ctx, "hr.manage");
  const v = requestSchema.parse(raw);
  const emp = await db.employee.findFirst({ where: { id: v.employeeId, organizationId: ctx.orgId } });
  if (!emp) throw new BusinessError("Employee not found.");
  const received = d(v.receivedOn);
  if (Number.isNaN(received.getTime())) throw new BusinessError("That date isn't valid.");
  if (received > todayUtc()) throw new BusinessError("A request can't have been received in the future.");
  const policy = await getHrPolicy(ctx.orgId);
  return db.$transaction(async (tx) => {
    const r = await tx.dataAccessRequest.create({
      data: {
        organizationId: ctx.orgId,
        requestNumber: await nextNumber(tx, ctx.orgId, "DATA_REQUEST"),
        employeeId: v.employeeId,
        requesterName: v.requesterName,
        channel: v.channel ?? null,
        receivedOn: received,
        dueOn: dueDateFor(received, policy.dsarResponseDays),
        createdBy: ctx.name,
      },
    });
    await logAudit(ctx, { action: "DSAR_OPEN", entity: "Employee", entityId: v.employeeId, newValue: { requestNumber: r.requestNumber, received: iso(received), due: iso(r.dueOn) } }, tx);
    return r;
  });
}

async function loadOpen(ctx: Ctx, id: string) {
  assertCan(ctx, "hr.manage");
  const r = await db.dataAccessRequest.findFirst({ where: { id, organizationId: ctx.orgId }, include: { employee: true } });
  if (!r) throw new BusinessError("Request not found.");
  if (r.status !== "OPEN") throw new BusinessError(`This request is already ${r.status.toLowerCase()}.`);
  return r;
}

export async function verifyIdentity(ctx: Ctx, id: string, note: string) {
  const r = await loadOpen(ctx, id);
  if (!note || note.trim().length < 5) throw new BusinessError("Say how you checked who they are (e.g. shown their staff ID in person).");
  const u = await db.dataAccessRequest.update({ where: { id }, data: { identityVerified: true, identityNote: note.trim(), verifiedBy: ctx.name } });
  await logAudit(ctx, { action: "DSAR_VERIFY", entity: "Employee", entityId: r.employeeId, reason: note });
  return u;
}

/** HR generates the file for an open, identity-checked request. The file is returned, never stored. */
export async function exportForRequest(ctx: Ctx, id: string) {
  assertCan(ctx, "employee.sensitive"); // the export includes bank, tax and pension details
  const r = await loadOpen(ctx, id);
  if (!r.identityVerified) throw new BusinessError("Check and record the person's identity before generating their data.");
  // governance step 5: a person's whole file is read here, so it is recorded BY THE REQUEST (its own id, shown as the request number), never by the employee, before anything is generated. If the
  // entry cannot be written, nothing is exported and the request is not marked exported. A person handling their own request is not recorded (reading your own is not).
  await recordSensitiveAccess(ctx, { kind: "DATA_EXPORT", entity: "DataAccessRequest", ref: r.id, subjectEmployeeId: r.employeeId });
  const data = await compileEmployeeData(ctx.orgId, r.employeeId);
  const pkg = packageExport(data);
  await db.dataAccessRequest.update({ where: { id }, data: { exportedAt: new Date(), exportChecksum: pkg.checksum, exportSections: pkg.sections } });
  await logAudit(ctx, { action: "DSAR_EXPORT", entity: "Employee", entityId: r.employeeId, newValue: { requestNumber: r.requestNumber, checksum: pkg.checksum, sections: pkg.sections } });
  return { ...pkg, data, requestNumber: r.requestNumber };
}

export async function completeRequest(ctx: Ctx, id: string, note?: string) {
  const r = await loadOpen(ctx, id);
  if (!r.exportedAt) throw new BusinessError("Generate the export first — a request is complete once the person has been given their data.");
  const u = await db.dataAccessRequest.update({ where: { id }, data: { status: "FULFILLED", handledBy: ctx.name, completedOn: todayUtc(), completionNote: note?.trim() || null } });
  await logAudit(ctx, { action: "DSAR_COMPLETE", entity: "Employee", entityId: r.employeeId, newValue: { requestNumber: r.requestNumber, onTime: todayUtc() <= r.dueOn }, reason: note });
  return u;
}

export async function refuseRequest(ctx: Ctx, id: string, reason: string) {
  const r = await loadOpen(ctx, id);
  if (!reason || reason.trim().length < 10) throw new BusinessError("Give the reason in a sentence — the person is entitled to be told why, and to complain.");
  const u = await db.dataAccessRequest.update({ where: { id }, data: { status: "REFUSED", handledBy: ctx.name, completedOn: todayUtc(), refusalReason: reason.trim() } });
  await logAudit(ctx, { action: "DSAR_REFUSE", entity: "Employee", entityId: r.employeeId, newValue: { requestNumber: r.requestNumber }, reason });
  return u;
}

export async function listRequests(ctx: Ctx) {
  assertCan(ctx, "hr.view");
  const today = todayUtc();
  const rows = await db.dataAccessRequest.findMany({
    where: { organizationId: ctx.orgId },
    include: { employee: { select: { id: true, employeeNumber: true, firstName: true, middleName: true, lastName: true, status: true } } },
    orderBy: [{ status: "asc" }, { dueOn: "asc" }],
  });
  return rows.map((r) => ({ ...r, state: dueState(r.status, r.dueOn, today), daysLeft: daysLeft(r.dueOn, today), canExport: can(ctx.role, "employee.sensitive") }));
}

/** Open requests that are overdue or nearly so, for the HR digest (no permission check — it runs as the system). */
export async function requestsNeedingAttention(orgId: string, today: Date) {
  const open = await db.dataAccessRequest.findMany({ where: { organizationId: orgId, status: "OPEN" }, include: { employee: true }, orderBy: { dueOn: "asc" } });
  return open.map((r) => ({ ...r, state: dueState(r.status, r.dueOn, today), daysLeft: daysLeft(r.dueOn, today) })).filter((r) => r.state === "OVERDUE" || r.state === "DUE_SOON");
}
