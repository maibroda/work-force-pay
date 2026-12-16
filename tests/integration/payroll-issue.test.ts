import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => undefined) }));

import JSZip from "jszip";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { ISSUED_BEFORE_THE_STEP } from "@/lib/payroll/issue";
import { createEmployee } from "@/server/services/employees";
import { employeePayslips, sendRunBack } from "@/server/services/payroll";
import { issuePayslips } from "@/server/services/payroll-issue";
import { deliveryOverview, emailPayslips, payslipPdf, payslipsZip, portalPayslipsZip, portalRegisterCsv, setPayslipEmail } from "@/server/services/payslips";
import { portalRun } from "@/server/services/portal";
import { isolatedOrg } from "../helpers";

/**
 * The Issue step (docs/plans/payroll-issue-step.md). Founder's decision, 2026-12-15: approval authorises payroll, Issue releases payslips and the other approved payroll outputs,
 * with separate permissions and separate audit records. Nothing here touches a calculation.
 */
const mail = vi.mocked(sendEmail);
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const isPdf = (b: Buffer | Uint8Array) => Buffer.from(b.slice(0, 5)).toString() === "%PDF-";

/** An APPROVED payroll of two people that has NOT been issued. */
async function world(status: "APPROVED" | "CALCULATED" | "SUPERSEDED" = "APPROVED") {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN", null, 1);
  const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "November 2026", year: 2026, month: 11, startDate: d("2026-11-01"), endDate: d("2026-11-30") } });
  const run = await db.payrollRun.create({
    data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status, calculationCount: 1, employeeCount: 2, approvedBy: "Finance 1", approvedByUserId: `${t.org.code}-FINANCE-1`, approvedAt: new Date() },
  });
  const emps: Awaited<ReturnType<typeof createEmployee>>[] = [];
  const recs: { id: string; employeeNumber: string }[] = [];
  for (const p of [{ first: "Ada", last: "Obi", email: "ada@example.test" }, { first: "Bayo", last: "Ade", email: "bayo@example.test" }]) {
    const e = await createEmployee(hr, { firstName: p.first, lastName: p.last, email: p.email, employmentDate: "2025-01-01", categoryId: t.guardId });
    emps.push(e);
    recs.push(
      await db.payrollRecord.create({
        data: {
          organizationId: t.org.id, runId: run.id, employeeId: e.id, employeeNumber: e.employeeNumber, employeeName: `${p.first} ${p.last}`, categoryName: "Security Guard",
          bankName: "GTBank", accountNumber: "0123456789", accountName: `${p.first} ${p.last}`.toUpperCase(), pensionPin: "PEN100200300400", taxId: "TIN1",
          basisDays: 30, daysWorked: 30, monthlyGross: 200000, earnedGross: 200000, totalEarnings: 200000, pensionBase: 0, employeePension: 16000, employerPension: 20000,
          taxableIncome: 184000, paye: 15500, totalDeductions: 31500, netPay: 168500, employerCost: 220000, taxRuleVersion: "NG-PAYE@1",
          lines: [{ type: "EARNING", code: "BASIC", name: "Basic", amount: 200000 }, { type: "DEDUCTION", code: "PAYE", name: "PAYE", amount: 15500 }],
          locations: [],
        },
      }),
    );
  }
  const asEmployee = (i: number) => ({ ...t.ctx("EMPLOYEE", emps[i].id, 1), employeeId: emps[i].id });
  return { t, run, emps, recs, asEmployee, officer: t.ctx("PAYROLL_ADMIN", null, 1), fin: t.ctx("FINANCE", null, 1), admin: t.ctx("COMPANY_ADMIN", null, 1), client: t.ctx("CLIENT_HR", null, 1) };
}

beforeEach(() => mail.mockClear());

describe("before the payroll is issued", () => {
  it("employees, the client's downloads and the staff zip and email do not get the payslips", async () => {
    const w = await world();
    await expect(payslipPdf(w.asEmployee(0), w.recs[0].id)).rejects.toThrow(/Payslip not found/);
    expect(await employeePayslips(w.asEmployee(0), w.emps[0].id)).toEqual([]);
    await expect(payslipsZip(w.fin, w.run.id)).rejects.toThrow(/not been issued/);
    await expect(portalPayslipsZip(w.client, w.run.id)).rejects.toThrow(/not been issued/);
    await expect(portalRegisterCsv(w.client, w.run.id)).rejects.toThrow(/not been issued/);
    await setPayslipEmail(w.admin, true);
    await expect(emailPayslips(w.fin, w.run.id)).rejects.toThrow(/not been issued/);
    expect(mail).not.toHaveBeenCalled();
    expect((await deliveryOverview(w.fin, w.run.id)).rows).toEqual([]);
  });

  it("the payroll officer can still check one payslip's figures, and the client can still review the payroll to approve it", async () => {
    const w = await world();
    expect(isPdf((await payslipPdf(w.fin, w.recs[0].id)).bytes)).toBe(true);
    expect((await portalRun(w.client, w.run.id)).run.id).toBe(w.run.id);
  });
});

describe("issuing", () => {
  it("releases the payslips to everyone it should, records who and when, and writes one audit entry of ids and counts", async () => {
    const w = await world();
    await issuePayslips(w.officer, w.run.id);
    const run = await db.payrollRun.findUniqueOrThrow({ where: { id: w.run.id } });
    expect(run).toMatchObject({ payslipsIssuedBy: w.officer.name, payslipsIssuedByUserId: w.officer.userId });
    expect(run.payslipsIssuedAt).toBeInstanceOf(Date);

    expect(isPdf((await payslipPdf(w.asEmployee(0), w.recs[0].id)).bytes)).toBe(true);
    await expect(payslipPdf(w.asEmployee(0), w.recs[1].id)).rejects.toThrow(/Payslip not found/); // still only their own
    expect((await employeePayslips(w.asEmployee(0), w.emps[0].id)).map((r) => r.id)).toEqual([w.recs[0].id]);
    const z = await payslipsZip(w.fin, w.run.id);
    expect(Object.keys((await JSZip.loadAsync(z.buffer)).files)).toHaveLength(2);
    expect((await portalPayslipsZip(w.client, w.run.id)).count).toBe(2);
    expect((await portalRegisterCsv(w.client, w.run.id)).csv).toContain("Ada Obi");
    await setPayslipEmail(w.admin, true);
    expect((await emailPayslips(w.fin, w.run.id)).map((o) => o.status)).toEqual(["SENT", "SENT"]);

    const audit = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: "PAYSLIPS_ISSUED" } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ entity: "PayrollRun", entityId: w.run.id, userName: w.officer.name });
    const text = JSON.stringify(audit[0]);
    for (const secret of ["Ada", "Obi", "Bayo", "200000", "168500", "0123456789"]) expect(text, secret).not.toContain(secret);
    expect(audit[0].newValue).toMatchObject({ payslips: 2, runNumber: 1, alsoApprovedIt: false });
  });

  it("a second issue changes nothing, says who issued it, and writes no second audit entry", async () => {
    const w = await world();
    await issuePayslips(w.officer, w.run.id);
    const before = await db.payrollRun.findUniqueOrThrow({ where: { id: w.run.id } });
    await expect(issuePayslips(w.officer, w.run.id)).rejects.toThrow(/Already issued.*Issued by PAYROLL_ADMIN 1/);
    await expect(issuePayslips(w.admin, w.run.id)).rejects.toThrow(/Already issued/);
    const after = await db.payrollRun.findUniqueOrThrow({ where: { id: w.run.id } });
    expect(after.payslipsIssuedAt).toEqual(before.payslipsIssuedAt);
    expect(after.payslipsIssuedBy).toBe(before.payslipsIssuedBy);
    expect(await db.auditLog.count({ where: { organizationId: w.t.org.id, action: "PAYSLIPS_ISSUED" } })).toBe(1);
  });

  it("records when the person who approved is also the one who issued (a small company)", async () => {
    const w = await world();
    await db.payrollRun.update({ where: { id: w.run.id }, data: { approvedByUserId: w.admin.userId } });
    await issuePayslips(w.admin, w.run.id);
    const audit = await db.auditLog.findFirstOrThrow({ where: { organizationId: w.t.org.id, action: "PAYSLIPS_ISSUED" } });
    expect(audit.newValue).toMatchObject({ alsoApprovedIt: true });
  });

  it("is refused for everyone without payroll.issue, in another company, and for a payroll that is not approved or was replaced", async () => {
    const w = await world();
    for (const role of ["FINANCE", "HR_ADMIN", "AUDITOR", "OPERATIONS", "SUPER_ADMIN", "EMPLOYEE", "CLIENT_HR"] as const)
      await expect(issuePayslips(w.t.ctx(role, null, 1), w.run.id), role).rejects.toThrow(/permission/);
    const other = await isolatedOrg();
    await expect(issuePayslips(other.ctx("PAYROLL_ADMIN", null, 1), w.run.id)).rejects.toThrow(/Payroll run not found/);
    const open = await world("CALCULATED");
    await expect(issuePayslips(open.officer, open.run.id)).rejects.toThrow(/once the payroll is approved/);
    const old = await world("SUPERSEDED");
    await expect(issuePayslips(old.officer, old.run.id)).rejects.toThrow(/replaced/);
    expect(await db.auditLog.count({ where: { action: "PAYSLIPS_ISSUED", organizationId: { in: [w.t.org.id, other.org.id, open.t.org.id, old.t.org.id] } } })).toBe(0);
    expect((await db.payrollRun.findUniqueOrThrow({ where: { id: w.run.id } })).payslipsIssuedAt).toBeNull();
  });
});

describe("sending an approved payroll back", () => {
  it("is refused once a person has issued it, and allowed (clearing the issue) when only the migration back-filled it", async () => {
    const w = await world();
    await issuePayslips(w.officer, w.run.id);
    await expect(sendRunBack(w.fin, w.run.id, "Please correct the housing allowance", "PAYROLL_RETURNED")).rejects.toThrow(/supplementary payroll/);
    expect((await db.payrollRun.findUniqueOrThrow({ where: { id: w.run.id } })).status).toBe("APPROVED");

    const old = await world();
    await db.payrollRun.update({ where: { id: old.run.id }, data: { payslipsIssuedAt: new Date(), payslipsIssuedBy: ISSUED_BEFORE_THE_STEP } });
    await sendRunBack(old.fin, old.run.id, "Please correct the housing allowance", "PAYROLL_RETURNED");
    expect(await db.payrollRun.findUniqueOrThrow({ where: { id: old.run.id } })).toMatchObject({ status: "CALCULATED", payslipsIssuedAt: null, payslipsIssuedBy: null, payslipsIssuedByUserId: null });
  });
});

describe("the database", () => {
  it("never records when without by (or by without when)", async () => {
    const w = await world();
    await expect(db.payrollRun.update({ where: { id: w.run.id }, data: { payslipsIssuedAt: new Date() } })).rejects.toThrow();
    await expect(db.payrollRun.update({ where: { id: w.run.id }, data: { payslipsIssuedBy: "Someone" } })).rejects.toThrow();
  });
});
