import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { QUEUES, type QueueKey } from "@/lib/waiting";
import { inboxFor, waitingOnMe } from "@/server/services/waiting-on-me";
import { isolatedOrg, uid } from "../helpers";

/**
 * THE APPROVAL INBOX (docs/plans/approval-inbox.md). One case per queue: an item raised by one approver is counted and listed for ANOTHER approver, never for the person who raised it where
 * the decision refuses them, never for another company and never for someone without the right. Records are written directly (this pins what the inbox READS; the services' own tests pin
 * the decisions). Invented data only, in the test's own companies.
 */
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const SECRET_NAME = "Zzqhidden";

async function actor(orgId: string, role: Ctx["role"], tag: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `inbox.${uid()}${tag}@inbox.test`.toLowerCase(), name: `Inbox ${role} ${tag}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

async function world() {
  const t = await isolatedOrg();
  const orgId = t.org.id;
  await db.organization.update({ where: { id: orgId }, data: { isBureau: true, rosterExceptionsEnabled: true } });
  const admin = await actor(orgId, "COMPANY_ADMIN", "1");
  const admin2 = await actor(orgId, "COMPANY_ADMIN", "2");
  const hr = await actor(orgId, "HR_ADMIN", "1");
  const hr2 = await actor(orgId, "HR_ADMIN", "2");
  const staff = await actor(orgId, "EMPLOYEE", "1");
  const other = await isolatedOrg();
  const outsider = await actor(other.org.id, "COMPANY_ADMIN", "3");
  await db.hourlyPaySetting.create({ data: { organizationId: orgId, enabled: true, changedBy: "Test", changedByUserId: admin.userId } });
  for (const approver of [admin, admin2])
    await db.userPolicyGrant.create({ data: { organizationId: orgId, userId: approver.userId, capability: "APPROVE_ACTIVATION", reason: "Test approver for the inbox", grantedByUserId: admin.userId, grantedBy: admin.name } });

  const person = async () => {
    const n = uid();
    return db.employee.create({ data: { organizationId: orgId, employeeNumber: `IB-${n}`, firstName: "Ivy", lastName: `${SECRET_NAME}${n}`, employmentDate: day("2020-01-06"), categoryId: t.guardId } });
  };
  const employee = await person();
  const client = await db.client.create({ data: { organizationId: orgId, code: `C${uid()}`, name: "Inbox Client" } });
  const contract = await db.contract.create({ data: { organizationId: orgId, clientId: client.id, contractNumber: `CT${uid()}`, name: "Inbox Contract", startDate: day("2025-01-01") } });
  const beat = await db.beat.create({ data: { organizationId: orgId, clientId: client.id, contractId: contract.id, code: `B${uid()}`, name: "Inbox Site" } });
  const period = await db.payrollPeriod.create({ data: { organizationId: orgId, name: "March 2079", year: 2079, month: 3, startDate: day("2079-03-01"), endDate: day("2079-03-31") } });
  return { t, orgId, admin, admin2, hr, hr2, staff, outsider, person, employee, client, contract, beat, period };
}
type W = Awaited<ReturnType<typeof world>>;

interface Case {
  key: Exclude<QueueKey, "ATTENDANCE" | "PAY_RATES" | "DETAIL_CHANGES" | "TRAINING" | "DATA_REQUESTS">;
  /** The decision refuses the person who raised the item. */
  separated: boolean;
  /** Who decides: HR administrators where company administrators hold no such right. */
  by?: "hr";
  /** Records one item raised by `maker`. */
  raise: (w: W, maker: Ctx) => Promise<unknown>;
}

const employment = async (w: W) => {
  const e = await w.person();
  const c = await db.employmentContract.create({ data: { organizationId: w.orgId, contractNumber: `EC${uid()}`, employeeId: e.id, type: "PERMANENT", jobTitle: "Guard", startDate: day("2025-01-06"), createdBy: "Test" } });
  return { e, c };
};
const requisition = (w: W, maker: Ctx, status: "PENDING_APPROVAL" | "APPROVED") =>
  db.jobRequisition.create({ data: { organizationId: w.orgId, requisitionNumber: `JR${uid()}`, title: "Night guard", categoryId: w.t.guardId, justification: "A new site opens", requestedBy: maker.name, requestedById: maker.userId, status } });
const candidate = async (w: W, maker: Ctx) => {
  const r = await requisition(w, maker, "APPROVED");
  return db.candidate.create({ data: { organizationId: w.orgId, candidateNumber: `CA${uid()}`, requisitionId: r.id, firstName: "Cal", lastName: SECRET_NAME, createdBy: "Test" } });
};
const loose = (maker: Ctx) => ({ requestedBy: maker.name, requestedByUserId: maker.userId });
const proposed = (maker: Ctx) => ({ proposedBy: maker.name, proposedByUserId: maker.userId });

const CASES: Case[] = [
  { key: "PAYROLL_RUNS", separated: true, raise: (w, m) => db.payrollRun.create({ data: { organizationId: w.orgId, periodId: w.period.id, runNumber: 7, status: "PENDING_APPROVAL", preparedByUserIds: [m.userId], submittedBy: m.name, submittedByUserId: m.userId, submittedAt: new Date() } }) },
  {
    key: "RECON_WAIVERS",
    separated: true,
    raise: async (w, m) => {
      const run = await db.payrollRun.create({ data: { organizationId: w.orgId, periodId: w.period.id, runNumber: 8, status: "APPROVED" } });
      return db.reconciliationWaiver.create({ data: { organizationId: w.orgId, runId: run.id, status: "REQUESTED", ...loose(m), reason: "Bank statement not yet in", payslipTotal: 1, differenceTotal: 0, materialityThreshold: 1, unexplained: 0 } });
    },
  },
  {
    key: "PAID_OUTSIDE_BANK",
    separated: true,
    raise: async (w, m) => {
      const run = await db.payrollRun.create({ data: { organizationId: w.orgId, periodId: w.period.id, runNumber: 11, status: "LOCKED" } });
      const record = await db.payrollRecord.create({
        data: {
          organizationId: w.orgId, runId: run.id, employeeId: w.employee.id, employeeNumber: w.employee.employeeNumber, employeeName: "Invented Person", categoryName: "Security Guard",
          basisDays: 30, daysWorked: 30, monthlyGross: 987654, earnedGross: 987654, totalEarnings: 987654, pensionBase: 0, employeePension: 0, employerPension: 0,
          taxableIncome: 987654, paye: 0, totalDeductions: 0, netPay: 987654, employerCost: 987654, taxRuleVersion: "test", lines: [], locations: [],
        },
      });
      const batch = await db.paymentBatch.create({ data: { organizationId: w.orgId, runId: run.id, batchNumber: `B${uid()}`, bankName: "Test Bank", totalAmount: 987654, count: 1, createdBy: m.name } });
      const txn = await db.paymentTransaction.create({ data: { organizationId: w.orgId, batchId: batch.id, recordId: record.id, employeeId: w.employee.id, amount: 987654, status: "REJECTED" } });
      return db.paymentOutsideBankRequest.create({ data: { organizationId: w.orgId, transactionId: txn.id, reference: `CHQ-${uid()}`, reason: "Paid by cheque", requestedBy: m.name, requestedByUserId: m.userId } });
    },
  },
  { key: "OVERTIME", separated: true, raise: (w, m) => db.overtime.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, clientId: w.client.id, contractId: w.contract.id, beatId: w.beat.id, periodId: w.period.id, date: day("2079-03-04"), hours: 3, amount: 987654, createdBy: m.name, createdByUserId: m.userId } }) },
  { key: "DEDUCTIONS", separated: true, raise: (w, m) => db.deduction.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, deductionType: "PENALTY", amount: 987654, periodId: w.period.id, reason: "Test", authorityReference: "REF-1", requestedBy: m.name, requestedByUserId: m.userId } }) },
  { key: "OTHER_EARNINGS", separated: true, raise: (w, m) => db.otherEarning.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, periodId: w.period.id, name: "Allowance", amount: 987654, reason: "Test", createdBy: m.name, createdByUserId: m.userId } }) },
  { key: "ARREARS", separated: true, raise: (w, m) => db.arrears.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, originalPeriodId: w.period.id, arrearsType: "SALARY_ADJUSTMENT", originalAmount: 1, correctedAmount: 2, difference: 1, grossImpact: 1, reason: "Test", requestedBy: m.name, requestedByUserId: m.userId } }) },
  {
    key: "HOLIDAY_ADJUSTMENTS",
    separated: true,
    raise: async (w, m) => {
      const run = await db.payrollRun.create({ data: { organizationId: w.orgId, periodId: w.period.id, runNumber: 9, status: "LOCKED" } });
      return db.holidayAdjustment.create({
        data: { organizationId: w.orgId, employeeId: w.employee.id, holidayDate: day("2079-03-10"), timeEntryId: `te-${uid()}`, shiftApprovedBy: m.name, shiftApprovedByUserId: m.userId, shiftApprovedAt: new Date(), originalRunId: run.id, originalLineId: `l-${uid()}`, originalClassification: "WEEKDAY", originalPaid: 1, workedMinutes: 60 },
      });
    },
  },
  { key: "CLIENT_INPUTS", separated: true, raise: (w, m) => db.clientInputBatch.create({ data: { organizationId: w.orgId, periodId: w.period.id, number: `CI${uid()}`, fileName: "march.csv", checksum: uid(), rowCount: 1, earningsTotal: 1, deductionsTotal: 0, submittedBy: m.name, submittedByUserId: m.userId } }) },
  {
    key: "SETTLEMENTS",
    separated: true,
    raise: async (w, m) => {
      const e = await w.person();
      const exit = await db.exitRecord.create({ data: { organizationId: w.orgId, employeeId: e.id, exitType: "RESIGNATION", noticeDate: day("2079-02-01"), lastWorkingDate: day("2079-03-01"), reason: "Test", initiatedBy: m.name, status: "APPROVED" } });
      return db.exitSettlement.create({ data: { organizationId: w.orgId, settlementNumber: `FS${uid()}`, exitRecordId: exit.id, employeeId: e.id, monthlyGross: 987654, monthlyBasic: 1, dailyRate: 1, payBasisSource: "TEST", serviceDays: 1, serviceYears: 1, preparedBy: m.name, preparedById: m.userId, status: "PENDING_APPROVAL" } });
    },
  },
  { key: "LOANS", separated: true, raise: (w, m) => db.staffLoan.create({ data: { organizationId: w.orgId, loanNumber: `LN${uid()}`, employeeId: w.employee.id, principal: 987654, installmentAmount: 1, firstDeductionYear: 2079, firstDeductionMonth: 3, reason: "Test", requestedBy: m.name, requestedById: m.userId, status: "PENDING_APPROVAL" } }) },
  { key: "HOURLY_RATES", separated: true, raise: (w, m) => db.hourlyRate.create({ data: { organizationId: w.orgId, scope: "CATEGORY", categoryId: w.t.guardId, weekdayRate: 1, weekendRate: 1, holidayRate: 1, effectiveFrom: day("2079-04-01"), reason: "Test", ...proposed(m) } }) },
  { key: "PAY_BASIS", separated: true, raise: (w, m) => db.contractPayBasis.create({ data: { organizationId: w.orgId, contractId: w.contract.id, basis: "WORKING_DAYS", effectiveFrom: day("2079-04-01"), reason: "Test", ...proposed(m) } }) },
  { key: "PAY_METHODS", separated: true, raise: (w, m) => db.employeeCompensationType.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, type: "HOURLY", effectiveFrom: day("2079-04-01"), reason: "Test", ...proposed(m) } }) },

  { key: "INVOICES", separated: true, raise: (w, m) => db.clientInvoice.create({ data: { organizationId: w.orgId, clientId: w.client.id, invoiceNumber: `INV-${uid()}`, invoiceDate: day("2079-03-31"), dueDate: day("2079-04-30"), source: "MANUAL", subtotal: 987654, totalAmount: 987654, createdBy: m.name, generatedByUserId: m.userId, status: "SUBMITTED", submittedByUserId: m.userId, submittedAt: new Date() } }) },
  {
    key: "PURCHASE_ORDERS",
    separated: true,
    raise: async (w, m) => {
      const vendor = await db.vendor.create({ data: { organizationId: w.orgId, name: `Vendor ${uid()}` } });
      return db.purchaseOrder.create({ data: { organizationId: w.orgId, orderNumber: `PO-${uid()}`, vendorId: vendor.id, description: "Boots", subtotal: 1, totalAmount: 1, ...loose(m), status: "PENDING_APPROVAL" } });
    },
  },
  {
    key: "BILL_EXCEPTIONS",
    separated: true,
    raise: async (w, m) => {
      const vendor = await db.vendor.create({ data: { organizationId: w.orgId, name: `Vendor ${uid()}` } });
      return db.purchaseInvoice.create({ data: { organizationId: w.orgId, vendorId: vendor.id, invoiceNumber: `BILL-${uid()}`, invoiceDate: day("2079-03-01"), dueDate: day("2079-04-01"), description: "Radios", subtotal: 1, totalAmount: 1, createdBy: m.name, createdByUserId: m.userId, matchStatus: "EXCEPTION" } });
    },
  },
  {
    key: "REFUNDS",
    separated: true,
    raise: async (w, m) => {
      const receipt = await db.clientReceipt.create({ data: { organizationId: w.orgId, clientId: w.client.id, amount: 1, receivedDate: day("2079-03-01"), recordedBy: m.name } });
      return db.clientRefund.create({ data: { organizationId: w.orgId, refundNumber: `RF-${uid()}`, receiptId: receipt.id, clientId: w.client.id, amount: 1, refundDate: day("2079-03-02"), reason: "Paid twice", ...loose(m) } });
    },
  },
  {
    key: "CLIENT_NOTES",
    separated: true,
    raise: async (w, m) => {
      const invoice = await db.clientInvoice.create({ data: { organizationId: w.orgId, clientId: w.client.id, invoiceNumber: `INV-${uid()}`, invoiceDate: day("2079-03-31"), dueDate: day("2079-04-30"), source: "MANUAL", subtotal: 1, totalAmount: 1, createdBy: "Test", status: "ISSUED" } });
      return db.clientNote.create({ data: { organizationId: w.orgId, noteNumber: `CN-${uid()}`, type: "CREDIT", invoiceId: invoice.id, clientId: w.client.id, noteDate: day("2079-04-01"), reasonCode: "BILLING_ERROR", reason: "Billed twice", netAmount: 1, totalAmount: 1, ...loose(m) } });
    },
  },
  { key: "JOURNALS", separated: true, raise: (w, m) => db.journalDocument.create({ data: { organizationId: w.orgId, documentNumber: `JD-${uid()}`, description: "Accrual", postingDate: day("2079-03-31"), createdBy: m.name, createdByUserId: m.userId, submittedByUserId: m.userId, submittedAt: new Date(), status: "SUBMITTED" } }) },
  {
    key: "REVERSALS",
    separated: true,
    raise: async (w, m) => {
      const entry = await db.journalEntry.create({ data: { organizationId: w.orgId, entryNumber: `JE-${uid()}`, postingDate: day("2079-03-01"), description: "Posted", source: "MANUAL", totalDebit: 1, totalCredit: 1, postedBy: "Test" } });
      return db.journalReversal.create({ data: { organizationId: w.orgId, journalId: entry.id, reason: "Posted to the wrong month", reverseDate: day("2079-03-31"), ...loose(m) } });
    },
  },
  {
    key: "TAX_RATES",
    separated: true,
    raise: async (w, m) => {
      const code = await db.taxCode.create({ data: { organizationId: w.orgId, code: `W${uid()}`, name: "Withholding", type: "WHT", createdBy: "Test" } });
      return db.taxRate.create({ data: { taxCodeId: code.id, ratePct: 5, effectiveFrom: day("2079-04-01"), reason: "Test", ...loose(m) } });
    },
  },
  { key: "BILLING_RULES", separated: true, raise: (w, m) => db.billingRule.create({ data: { organizationId: w.orgId, contractId: w.contract.id, directPct: 60, indirectPct: 40, effectiveFrom: day("2079-04-01"), reason: "Test", ...loose(m) } }) },

  { key: "LEAVE", separated: true, raise: (w, m) => db.leaveRequest.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, cycleStart: day("2079-01-01"), cycleEnd: day("2079-12-31"), startDate: day("2079-05-04"), endDate: day("2079-05-08"), workingDays: 5, requestedBy: m.name, requestedByUserId: m.userId } }) },
  { key: "SICK_SPELLS", separated: true, raise: async (w, m) => db.sickSpell.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, cycleStart: day("2079-01-01"), cycleEnd: day("2079-12-31"), startDate: day("2079-06-01"), endDate: day("2079-06-02"), workingDays: 2, certificateDocumentId: (await db.employeeDocument.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, documentType: "NATIONAL_ID", fileReference: "synthetic", uploadedBy: "Test" } })).id, recordedBy: m.name, recordedByUserId: m.userId } }) },
  { key: "EXITS", separated: true, raise: async (w, m) => db.exitRecord.create({ data: { organizationId: w.orgId, employeeId: (await w.person()).id, exitType: "RESIGNATION", noticeDate: day("2079-02-01"), lastWorkingDate: day("2079-03-01"), reason: "Test", initiatedBy: m.name, initiatedByUserId: m.userId } }) },
  { key: "DISCIPLINE", separated: true, raise: (w, m) => db.disciplinaryRecord.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, type: "WRITTEN_WARNING", incidentDate: day("2079-03-01"), description: "Test", issuedBy: m.name, issuedByUserId: m.userId } }) },
  { key: "DOCUMENTS", separated: true, raise: async (w, m) => {
      const type = await db.employeeDocumentType.create({ data: { organizationId: w.orgId, category: "EMPLOYMENT", code: `D${uid()}`, name: `Certificate ${uid()}` } });
      return db.employeeDocument.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, documentType: "NATIONAL_ID", typeId: type.id, fileReference: "synthetic", uploadedBy: m.name, status: "SUBMITTED", submittedByUserId: m.userId, submittedBy: m.name, submittedAt: new Date() } });
    } },
  { key: "REQUISITIONS", separated: true, raise: (w, m) => requisition(w, m, "PENDING_APPROVAL") },
  { key: "OFFERS", separated: true, raise: async (w, m) => db.jobOffer.create({ data: { organizationId: w.orgId, offerNumber: `JO-${uid()}`, candidateId: (await candidate(w, m)).id, jobTitle: "Night guard", monthlyGross: 987654, startDate: day("2079-05-01"), validUntil: day("2079-04-20"), createdBy: m.name, createdById: m.userId, status: "PENDING_APPROVAL" } }) },
  { key: "SELECTIONS", separated: true, raise: async (w, m) => db.candidateSelection.create({ data: { organizationId: w.orgId, candidateId: (await candidate(w, m)).id, recommendedById: m.userId, recommendedBy: m.name, note: "Strongest candidate" } }) },
  {
    key: "TRAINING_COSTS",
    separated: true,
    raise: async (w, m) => {
      const programme = await db.trainingProgramme.create({ data: { organizationId: w.orgId, name: `Fire ${uid()}`, createdBy: "Test" } });
      const session = await db.trainingSession.create({ data: { organizationId: w.orgId, programmeId: programme.id, sessionDate: day("2079-04-01"), seats: 5, createdBy: "Test" } });
      return db.trainingCostLine.create({ data: { organizationId: w.orgId, sessionId: session.id, kind: "FEE", amount: 987654, description: "Course fee", status: "PENDING", recordedById: m.userId, recordedBy: m.name } });
    },
  },
  { key: "PROMOTIONS", separated: true, raise: (w, m) => db.promotionProposal.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, fromCategoryId: w.t.guardId, toCategoryId: w.t.officeId, reason: "Ready for the office", intendedOn: day("2079-05-01"), ...proposed(m) } }) },
  {
    key: "AWARDS",
    separated: true,
    raise: async (w, m) => {
      const type = await db.recognitionAwardType.create({ data: { organizationId: w.orgId, name: `Star ${uid()}`, createdBy: "Test" } });
      return db.recognitionAward.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, typeId: type.id, citation: "Kept the site safe", nominatedByUserId: m.userId, nominatedBy: m.name } });
    },
  },
  {
    key: "APPRAISALS",
    separated: true,
    raise: async (w, m) => {
      const cycle = await db.appraisalCycle.create({ data: { organizationId: w.orgId, name: `2079 ${uid()}`, periodStart: day("2079-01-01"), periodEnd: day("2079-06-30"), dueDate: day("2079-07-31"), createdBy: "Test" } });
      return db.appraisal.create({ data: { organizationId: w.orgId, cycleId: cycle.id, employeeId: w.employee.id, status: "SUBMITTED", reviewerUserId: m.userId, submittedAt: new Date() } });
    },
  },
  { key: "ERASURES", separated: true, raise: async (w, m) => db.employeeErasure.create({ data: { organizationId: w.orgId, employeeId: (await w.person()).id, kind: "REQUEST", reason: "Asked to be erased", ...loose(m) } }) },
  { key: "GUARANTORS", separated: false, raise: (w, m) => db.employeeGuarantor.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, fullName: SECRET_NAME, relationship: "Uncle", phone: "+2340000000000", address: "1 Test Road", recordedBy: m.name, recordedByUserId: m.userId } }) },
  { key: "IMPROVEMENT_PLANS", separated: true, raise: (w, m) => db.performanceImprovementPlan.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, concerns: "Late", startDate: day("2079-03-01"), endDate: day("2079-06-01"), originalEndDate: day("2079-06-01"), ownerUserId: m.userId, ownerName: m.name, draftedByUserId: m.userId, draftedBy: m.name, status: "AWAITING_APPROVAL", submittedAt: new Date() } }) },
  {
    key: "PROBATION_REVIEWS",
    separated: true,
    raise: async (w, m) => {
      const { e, c } = await employment(w);
      return db.probationReview.create({ data: { organizationId: w.orgId, employeeId: e.id, contractId: c.id, round: 1, recommendation: "CONFIRM", recommendationNote: "Does well", recommendedByUserId: m.userId, recommendedBy: m.name, status: "RECOMMENDED" } });
    },
  },
  {
    key: "PROBATION_DECISIONS",
    separated: true,
    raise: async (w, m) => {
      const { e, c } = await employment(w);
      return db.probationReview.create({ data: { organizationId: w.orgId, employeeId: e.id, contractId: c.id, round: 1, recommendation: "CONFIRM", recommendationNote: "Does well", recommendedByUserId: m.userId, recommendedBy: m.name, reviewedByUserId: m.userId, reviewedBy: m.name, status: "FORWARDED" } });
    },
  },
  {
    key: "SUCCESSORS",
    separated: true,
    by: "hr",
    raise: async (w, m) => {
      const role = await db.successionRole.create({ data: { organizationId: w.orgId, categoryId: w.t.officeId, createdBy: "Test" } });
      return db.successionCandidate.create({ data: { organizationId: w.orgId, roleId: role.id, employeeId: w.employee.id, readiness: "READY_NOW", status: "PROPOSED", createdBy: m.name, proposedByUserId: m.userId } });
    },
  },

  { key: "TIME_ENTRIES", separated: true, raise: (w, m) => db.timeEntry.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, clientId: w.client.id, contractId: w.contract.id, beatId: w.beat.id, clockIn: new Date("2079-03-03T07:00:00Z"), clockOut: new Date("2079-03-03T15:00:00Z"), capturedBy: m.name, capturedByUserId: m.userId, status: "SUBMITTED", submittedAt: new Date() } }) },
  { key: "MOVEMENTS", separated: true, raise: (w, m) => db.staffMovement.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, movementType: "PERMANENT_TRANSFER", toClientId: w.client.id, toContractId: w.contract.id, toBeatId: w.beat.id, movementDate: day("2079-03-01"), effectiveDate: day("2079-04-01"), reason: "Test", requestedBy: m.name, requestedByUserId: m.userId } }) },
  {
    key: "ROSTER_EXCEPTIONS",
    separated: true,
    raise: async (w, m) => {
      const roster = await db.roster.create({ data: { organizationId: w.orgId, beatId: w.beat.id, name: `Week ${uid()}`, startDate: day("2079-03-01"), endDate: day("2079-03-07") } });
      const shift = await db.shiftDefinition.create({ data: { organizationId: w.orgId, code: `S${uid()}`, name: "Day", startMinute: 420, endMinute: 900 } });
      return db.rosterException.create({ data: { organizationId: w.orgId, rosterId: roster.id, kind: "DOUBLE", employeeId: w.employee.id, date: day("2079-03-02"), shiftDefinitionId: shift.id, reason: "Cover needed", ...loose(m) } });
    },
  },

  {
    key: "RULE_RELEASES",
    separated: true,
    by: "hr",
    raise: (w, m) => db.ruleRelease.create({ data: { bureauOrganizationId: w.orgId, kind: "PENSION", ruleId: `r-${uid()}`, label: "Pension test", version: "1", effectiveFrom: day("2079-01-01"), summary: "Pension rates for the test", source: "Test circular", checksum: uid(), ...proposed(m) } }),
  },
  { key: "MINIMUM_WAGE", separated: true, raise: (w, m) => db.minimumWageSettingChange.create({ data: { organizationId: w.orgId, requestedApplies: false, reason: "This company is exempt from the floor", ...loose(m) } }) },
  { key: "ACTIVATIONS", separated: true, raise: (w, m) => db.policyActivation.create({ data: { organizationId: w.orgId, kind: "HOURLY_PAY_ON", reason: "Ready", ...loose(m), gateAtRequest: {} } }) },
  { key: "SUPPORT_ACCESS", separated: false, raise: async (w) => db.supportAccessGrant.create({ data: { organizationId: w.orgId, supportUserId: (await actor(w.orgId, "SUPER_ADMIN", "9")).userId, supportName: "Platform support", reason: "Help the company with a payroll run", areas: ["PAYROLL"], requestedHours: 2 } }) },
];

const countFor = async (ctx: Ctx, key: QueueKey) => (await waitingOnMe(ctx)).find((i) => i.key === key)?.count ?? 0;
const listedFor = async (ctx: Ctx, key: QueueKey) => (await inboxFor(ctx)).entries.filter((e) => e.queue === key);

describe("every queue of the approval inbox", () => {
  let w: W;
  beforeAll(async () => {
    w = await world();
  });

  it("has a test case, so no queue ships untested", () => {
    const covered = new Set<string>([...CASES.map((c) => c.key), "ATTENDANCE", "PAY_RATES", "DETAIL_CHANGES", "TRAINING", "DATA_REQUESTS"]);
    expect(QUEUES.map((q) => q.key).filter((k) => !covered.has(k))).toEqual([]);
  });

  it.each(CASES)("$key: counts and lists for another approver only", async (c) => {
    const [maker, checker] = c.by === "hr" ? [w.hr, w.hr2] : [w.admin, w.admin2];
    const before = await countFor(checker, c.key);
    await c.raise(w, maker);
    // the count rises by one for someone who may decide it, and the list agrees with the count
    expect(await countFor(checker, c.key)).toBe(before + 1);
    expect(await listedFor(checker, c.key)).toHaveLength(before + 1);
    // the person who raised it is not offered it where the decision would refuse them
    if (c.separated) expect(await countFor(maker, c.key)).toBe(0);
    else expect(await countFor(maker, c.key)).toBe(before + 1);
    // never another company's, and never someone without the right
    expect(await countFor(w.outsider, c.key)).toBe(0);
    expect(await countFor(w.staff, c.key)).toBe(0);
  });
});

describe("what the list carries", () => {
  it("names the record and who raised it, never an employee, an amount or anything outside the company", async () => {
    const w = await world();
    await db.staffLoan.create({ data: { organizationId: w.orgId, loanNumber: "LN-INBOX-1", employeeId: w.employee.id, principal: 987654, installmentAmount: 1, firstDeductionYear: 2079, firstDeductionMonth: 3, reason: "Private reason here", requestedBy: w.admin.name, requestedById: w.admin.userId, status: "PENDING_APPROVAL" } });
    const inbox = await inboxFor(w.admin2);
    const loan = inbox.entries.find((e) => e.queue === "LOANS")!;
    expect(loan).toMatchObject({ reference: "LN-INBOX-1", submittedBy: w.admin.name, title: "Loan approval required", area: "Payroll", href: expect.stringMatching(/^\/payroll\/loans\//) });
    expect(loan.since).toEqual(expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/));
    const text = JSON.stringify(inbox);
    for (const secret of [SECRET_NAME, "987654", "Private reason here"]) expect(text).not.toContain(secret);
    expect(inbox.total).toBeGreaterThanOrEqual(1);
  });

  it("says nothing about a sickness beyond that a spell is waiting", async () => {
    const w = await world();
    const certificate = await db.employeeDocument.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, documentType: "NATIONAL_ID", fileReference: "synthetic", uploadedBy: "Test" } });
    await db.sickSpell.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, cycleStart: day("2079-01-01"), cycleEnd: day("2079-12-31"), startDate: day("2079-06-01"), endDate: day("2079-06-02"), workingDays: 2, certificateDocumentId: certificate.id, recordedBy: w.admin.name, recordedByUserId: w.admin.userId } });
    const entry = (await listedFor(w.admin2, "SICK_SPELLS"))[0];
    expect(entry).toMatchObject({ reference: null, submittedBy: w.admin.name, href: "/leave" });
    expect(JSON.stringify(entry)).not.toContain("2079-06");
  });

  it("drops an item once it has been decided, and records nothing by reading", async () => {
    const w = await world();
    const loan = await db.staffLoan.create({ data: { organizationId: w.orgId, loanNumber: `LN${uid()}`, employeeId: w.employee.id, principal: 1, installmentAmount: 1, firstDeductionYear: 2079, firstDeductionMonth: 3, reason: "Test", requestedBy: w.admin.name, requestedById: w.admin.userId, status: "PENDING_APPROVAL" } });
    const audit = () => db.auditLog.count({ where: { organizationId: w.orgId } });
    const before = await audit();
    expect(await countFor(w.admin2, "LOANS")).toBe(1);
    await db.staffLoan.update({ where: { id: loan.id }, data: { status: "REJECTED" } });
    expect(await countFor(w.admin2, "LOANS")).toBe(0);
    expect(await listedFor(w.admin2, "LOANS")).toEqual([]);
    expect(await audit()).toBe(before);
  });

  it("keeps your own guarantor out of your list once the company requires a second verifier", async () => {
    const w = await world();
    await db.employeeGuarantor.create({ data: { organizationId: w.orgId, employeeId: w.employee.id, fullName: "Gua Rantor", relationship: "Uncle", phone: "+2340000000000", address: "1 Test Road", recordedBy: w.admin.name, recordedByUserId: w.admin.userId } });
    expect(await countFor(w.admin, "GUARANTORS")).toBe(1);
    await db.hrPolicy.upsert({ where: { organizationId: w.orgId }, update: { guarantorSeparateVerifier: true }, create: { organizationId: w.orgId, guarantorSeparateVerifier: true } });
    expect(await countFor(w.admin, "GUARANTORS")).toBe(0);
    expect(await countFor(w.admin2, "GUARANTORS")).toBe(1);
  });

  it("offers a supervisor only the leave of their own site", async () => {
    const w = await world();
    const supervisor = await actor(w.orgId, "SUPERVISOR", "1");
    const leave = async (employeeId: string) => db.leaveRequest.create({ data: { organizationId: w.orgId, employeeId, cycleStart: day("2079-01-01"), cycleEnd: day("2079-12-31"), startDate: day("2079-05-04"), endDate: day("2079-05-08"), workingDays: 5, requestedBy: "Test" } });
    await leave(w.employee.id);
    expect(await countFor(supervisor, "LEAVE")).toBe(0);
    await db.beat.update({ where: { id: w.beat.id }, data: { supervisorId: supervisor.userId } });
    await db.employee.update({ where: { id: w.employee.id }, data: { currentBeatId: w.beat.id } });
    expect(await countFor(supervisor, "LEAVE")).toBe(1);
  });
});
