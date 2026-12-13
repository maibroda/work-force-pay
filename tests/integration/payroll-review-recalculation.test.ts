import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { eachDay, iso, monthEnd, monthStart } from "@/lib/dates";
import { DEFAULT_EARNINGS } from "@/lib/payroll/structure";
import { addContractRate, createBeat, createClient, createContract } from "@/server/services/clients";
import { createStructure } from "@/server/services/structures";
import { createEmployee } from "@/server/services/employees";
import { deployEmployee, recordAttendance } from "@/server/services/operations";
import { createPeriod, reviewRun, runPayroll } from "@/server/services/payroll";
import { ctxFor, explainVariances, uid } from "../helpers";

/**
 * Payroll governance step 1: a review covers the figures it was given. Recalculating the payroll changes the figures, so it must clear the
 * review (and any sign-off) and put the payroll back to Calculated; otherwise an old review would quietly cover new numbers.
 * Runs real payroll for one invented employee, in a period (June 2034) that no other test uses.
 */
const pct = (arr: number[]) =>
  DEFAULT_EARNINGS.map((c, i) => ({ code: c.code, name: c.name, calcType: "PERCENTAGE" as const, percentage: arr[i], taxable: true, pensionable: c.pensionable }));

describe("recalculating a reviewed payroll", () => {
  it("clears the review and returns the payroll to Calculated, so it has to be reviewed again", async () => {
    const admin = await ctxFor("COMPANY_ADMIN");
    const ops = await ctxFor("OPERATIONS");
    const payroll = await ctxFor("PAYROLL_ADMIN");
    const reviewer = await ctxFor("FINANCE");
    expect(reviewer.userId).not.toBe(payroll.userId);
    const tag = uid();
    const [year, month] = [2034, 6];
    const from = iso(monthStart(year, month));

    const client = await createClient(admin, { name: `Review Client ${tag}` });
    const structure = await createStructure(admin, { code: `RV-${tag}`, name: `RV Structure ${tag}`, effectiveFrom: from, activate: true, components: pct([10, 14, 15, 5, 15, 20, 2.5, 5, 13.5]) });
    const contract = await createContract(admin, { clientId: client.id, name: `RV Contract ${tag}`, startDate: from, defaultStructureId: structure.id, operativeSharePct: 70, businessLine: "GUARDING" });
    const cat = await db.employeeCategory.findFirstOrThrow({ where: { organizationId: admin.orgId, code: "GUARD" } });
    await addContractRate(admin, { contractId: contract.id, categoryId: cat.id, salaryStructureId: structure.id, agreedRate: 120000, effectiveFrom: from });
    const beat = await createBeat(admin, { contractId: contract.id, name: `RV Site ${tag}`, approvedStrength: 1 });
    const emp = await createEmployee(admin, { firstName: "Review", lastName: `Staff${tag}`, employmentDate: from, categoryId: cat.id, bankName: "GTBank", accountNumber: `63${String(Date.now()).slice(-8)}`, accountName: `REVIEW STAFF${tag}` });
    await deployEmployee(ops, { employeeId: emp.id, beatId: beat.id, startDate: from });
    await recordAttendance(ops, eachDay(monthStart(year, month), monthEnd(year, month)).map((dt) => ({ employeeId: emp.id, beatId: beat.id, date: iso(dt), status: "PRESENT" as const })));

    const period = await createPeriod(payroll, year, month);
    const run = await runPayroll(payroll, period.id);
    await expect(reviewRun(reviewer, run.id)).rejects.toThrow(/can't be reviewed yet/i); // the first payroll raises variance findings that need a written explanation: the review waits for them
    await explainVariances(payroll, run.id);
    await reviewRun(reviewer, run.id, { comments: "Findings from the calculation are still open; accepted for this test." }); // a review with findings open needs a note
    expect(await db.payrollRun.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({ status: "REVIEWED", reviewedByUserId: reviewer.userId });

    // a sole-operator exception asked for on these figures (written straight into the table: this company has many payroll users, so the service would refuse it)
    const reviewed = await db.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
    await db.approvalException.create({
      data: { organizationId: reviewed.organizationId, runId: run.id, requestedByUserId: payroll.userId, requestedBy: payroll.name, reason: "Test", acknowledgement: "Test", controlUserCount: 1, calculationCount: reviewed.calculationCount, status: "ACTIVE", live: true },
    });

    await runPayroll(payroll, period.id); // the figures are calculated again
    const after = await db.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
    // ... which ends the exception: it covered the old figures only
    expect(await db.approvalException.findFirstOrThrow({ where: { runId: run.id } })).toMatchObject({ status: "REVOKED", live: null });
    expect(after).toMatchObject({ status: "CALCULATED", reviewedBy: null, reviewedByUserId: null, reviewedAt: null, selfReviewed: false });
    const events = await db.runStatusEvent.findMany({ where: { runId: run.id }, orderBy: { createdAt: "asc" } });
    expect(events.slice(-3).map((e) => `${e.fromStatus ?? "-"}>${e.toStatus}`)).toEqual(["DRAFT>CALCULATED", "CALCULATED>REVIEWED", "REVIEWED>CALCULATED"]);
  });
});
