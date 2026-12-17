import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { copyStatutoryRules } from "@/server/services/statutory";
import { createPeriod } from "@/server/services/payroll";
import { createEmployee } from "@/server/services/employees";
import { createClient } from "@/server/services/clients";
import { peopleCheck } from "@/server/services/payroll-precheck";
import { problemsFor, problemsForCard } from "@/server/services/problems";
import type { ProblemRow } from "@/lib/problems";
import { billingWorld } from "../billing-fixture";
import { installStandardTax } from "@/server/services/tax-engine";
import { isolatedOrg, uid } from "../helpers";

/**
 * THE PROBLEMS PAGE (docs/plans/problems-page.md). Every test runs in its OWN company in the invented year 2087, with invented people. The page reads four existing checks and writes nothing:
 * the setup rule books, the People check, the open findings on runs not yet approved, and the input and reconciliation records; plus, for payment officers, payrolls locked but never invoiced.
 */
const Y = 2087;

async function actor(orgId: string, role: Ctx["role"], tag: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `prob.${role.toLowerCase()}.${tag}@prob.test`.toLowerCase(), name: `Prob ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

/** A company with its own users; `rules` gives it a copy of the four rule books the seeded demo company has (from 2020-01-01, open-ended). */
async function company(rules: boolean) {
  const t = await isolatedOrg();
  const tag = uid();
  if (rules) {
    const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
    await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
  }
  const [admin, payroll, hr, auditor, employee] = await Promise.all((["COMPANY_ADMIN", "PAYROLL_ADMIN", "HR_ADMIN", "AUDITOR", "EMPLOYEE"] as const).map((r) => actor(t.org.id, r, tag)));
  return { t, orgId: t.org.id, admin, payroll, hr, auditor, employee };
}

const rowsOf = async (ctx: Ctx): Promise<ProblemRow[]> => (await problemsFor(ctx)).groups.flatMap((g) => g.rows);
const person = (c: { admin: Ctx; t: { guardId: string } }, label: string) =>
  createEmployee(c.admin, { firstName: "Prob", lastName: `${label}${uid()}`, employmentDate: `${Y}-06-01`, categoryId: c.t.guardId });
const run = (orgId: string, periodId: string, runNumber: number, status: "DRAFT" | "CALCULATED" | "APPROVED" | "LOCKED" | "SUPERSEDED") => db.payrollRun.create({ data: { organizationId: orgId, periodId, runNumber, status } });
const issue = (orgId: string, runId: string, o: { code: string; severity: "CRITICAL" | "WARNING" | "INFO"; employeeId?: string; resolved?: boolean; overridden?: boolean; requiresExplanation?: boolean; explanation?: string; policyRef?: string; message?: string }) =>
  db.payrollValidationIssue.create({
    data: { organizationId: orgId, runId, employeeId: o.employeeId ?? null, category: "BANK", severity: o.severity, code: o.code, message: o.message ?? `invented message for ${o.code}`, resolved: o.resolved ?? false, overridden: o.overridden ?? false, requiresExplanation: o.requiresExplanation ?? false, explanation: o.explanation ?? null, policyRef: o.policyRef ?? null },
  });

describe("the setup rule books", () => {
  it("names each missing rule book under 'Blocks payroll', with its catalog reference and the screen that adds it", async () => {
    const c = await company(false);
    const rows = (await rowsOf(c.payroll)).filter((r) => r.source === "SETUP");
    expect(rows.map((r) => r.code).sort()).toEqual(["RULE_MISSING_EMPLOYER_COST", "RULE_MISSING_PAYROLL", "RULE_MISSING_PENSION", "RULE_MISSING_TAX"]);
    for (const r of rows) {
      expect(r.group).toBe("BLOCKS_PAYROLL");
      expect(r.severity).toBe("CRITICAL");
      expect(r.fixHref).toMatch(/^\//);
    }
    const ref = Object.fromEntries(rows.map((r) => [r.code, r.ref]));
    expect(ref).toEqual({ RULE_MISSING_TAX: "PAY-002", RULE_MISSING_PAYROLL: "PAY-001", RULE_MISSING_EMPLOYER_COST: "PAY-003", RULE_MISSING_PENSION: undefined });
    const page = await problemsFor(c.payroll);
    expect(page.groups[0].group).toBe("BLOCKS_PAYROLL");
    expect(page.headline).toBe("4 problems block the next payroll.");
  });

  it("names only the ones that are missing, and nothing when all four are in place", async () => {
    const c = await company(true);
    expect((await rowsOf(c.payroll)).filter((r) => r.source === "SETUP")).toEqual([]);
    expect((await problemsFor(c.payroll)).headline).toBe("Nothing is blocking your payroll or invoices.");
    await db.payrollRule.deleteMany({ where: { organizationId: c.orgId } });
    const one = (await rowsOf(c.payroll)).filter((r) => r.source === "SETUP");
    expect(one.map((r) => r.code)).toEqual(["RULE_MISSING_PAYROLL"]);
  });
});

describe("open findings on payrolls not yet approved", () => {
  it("sorts each into the group it blocks, counts people, and leaves out what is resolved, overridden, a policy note, approved or replaced", async () => {
    const c = await company(true);
    const p = await createPeriod(c.payroll, Y, 7);
    const r1 = await run(c.orgId, p.id, 1, "CALCULATED");
    const a = await person(c, "A");
    const b = await person(c, "B");
    await issue(c.orgId, r1.id, { code: "BANK_MISSING", severity: "CRITICAL", employeeId: a.id });
    await issue(c.orgId, r1.id, { code: "BANK_MISSING", severity: "CRITICAL", employeeId: b.id });
    await issue(c.orgId, r1.id, { code: "NET_VARIANCE", severity: "WARNING", employeeId: a.id, requiresExplanation: true });
    await issue(c.orgId, r1.id, { code: "OVERTIME_HIGH", severity: "WARNING", employeeId: a.id, requiresExplanation: true, explanation: "Approved by the client" });
    await issue(c.orgId, r1.id, { code: "NO_RATE", severity: "INFO", employeeId: b.id });
    // none of these should appear
    await issue(c.orgId, r1.id, { code: "GONE_RESOLVED", severity: "CRITICAL", resolved: true });
    await issue(c.orgId, r1.id, { code: "GONE_OVERRIDDEN", severity: "CRITICAL", overridden: true });
    await issue(c.orgId, r1.id, { code: "GONE_POLICY", severity: "CRITICAL", policyRef: "POL-1" });
    const approved = await run(c.orgId, p.id, 2, "APPROVED");
    await issue(c.orgId, approved.id, { code: "GONE_APPROVED_RUN", severity: "CRITICAL" });
    const replaced = await run(c.orgId, p.id, 3, "SUPERSEDED");
    await issue(c.orgId, replaced.id, { code: "GONE_REPLACED_RUN", severity: "CRITICAL" });

    const rows = (await rowsOf(c.payroll)).filter((r) => r.source === "RUN_FINDING");
    const by = Object.fromEntries(rows.map((r) => [r.code, r]));
    expect(Object.keys(by).sort()).toEqual(["BANK_MISSING", "NET_VARIANCE", "NO_RATE", "OVERTIME_HIGH"]);
    expect(by.BANK_MISSING).toMatchObject({ group: "BLOCKS_PAYROLL", severity: "CRITICAL", count: 2, unit: "person", title: "No bank account", scope: p.id });
    expect(by.NET_VARIANCE).toMatchObject({ group: "BLOCKS_SIGN_OFF", severity: "WARNING", count: 1 });
    expect(by.OVERTIME_HIGH).toMatchObject({ group: "WORTH_A_LOOK", severity: "WARNING" });
    expect(by.NO_RATE).toMatchObject({ group: "WORTH_A_LOOK", severity: "INFO", title: "No rate" });
    for (const r of rows) expect(r.fixHref).toBe(`/payroll/runs/${r1.id}`);
  });

  it("counts a person once however many findings they have, and a finding with no person as one finding", async () => {
    const c = await company(true);
    const p = await createPeriod(c.payroll, Y, 7);
    const r1 = await run(c.orgId, p.id, 1, "CALCULATED");
    const a = await person(c, "A");
    await issue(c.orgId, r1.id, { code: "BANK_MISSING", severity: "CRITICAL", employeeId: a.id });
    await issue(c.orgId, r1.id, { code: "BANK_MISSING", severity: "CRITICAL", employeeId: a.id });
    await issue(c.orgId, r1.id, { code: "RUN_NOTE", severity: "CRITICAL" });
    await issue(c.orgId, r1.id, { code: "RUN_NOTE", severity: "CRITICAL" });
    const by = Object.fromEntries((await rowsOf(c.payroll)).filter((r) => r.source === "RUN_FINDING").map((r) => [r.code, r]));
    expect(by.BANK_MISSING).toMatchObject({ count: 1, unit: "person" });
    expect(by.RUN_NOTE).toMatchObject({ count: 2, unit: "finding" });
  });

  it("never carries a person's name or the finding's own message", async () => {
    const c = await company(true);
    const p = await createPeriod(c.payroll, Y, 7);
    const r1 = await run(c.orgId, p.id, 1, "CALCULATED");
    const a = await person(c, "Secretname");
    await issue(c.orgId, r1.id, { code: "BANK_MISSING", severity: "CRITICAL", employeeId: a.id, message: "EMP-777 Secretname Person has no bank account 0123456789" });
    const text = JSON.stringify(await problemsFor(c.payroll));
    for (const leak of ["Secretname", "EMP-777", "0123456789", "has no bank account"]) expect(text).not.toContain(leak);
  });
});

describe("the People check rows", () => {
  it("shows what the People check shows, counted by person, and hides a fault the run already reports", async () => {
    const c = await company(true);
    const p = await createPeriod(c.payroll, Y, 7);
    const a = await person(c, "A");
    const b = await person(c, "B");
    const check = await peopleCheck(c.payroll, p.id);
    const codes = [...new Set(check.findings.filter((f) => f.employeeId).map((f) => f.code))];
    expect(codes).toContain("BANK_MISSING");
    expect(check.findings.filter((f) => f.code === "BANK_MISSING").map((f) => f.employeeId).sort()).toEqual([a.id, b.id].sort());

    const rows = (await rowsOf(c.payroll)).filter((r) => r.source === "PEOPLE_CHECK");
    for (const code of codes) {
      const fs = check.findings.filter((f) => f.code === code);
      const row = rows.find((r) => r.code === code)!;
      expect(row, code).toBeDefined();
      expect(row.count).toBe(new Set(fs.map((f) => f.employeeId)).size);
      expect(row.group).toBe(fs.some((f) => f.severity === "CRITICAL") ? "BLOCKS_PAYROLL" : "WORTH_A_LOOK");
      expect(row.scope).toBe(p.id);
    }

    // once a run exists and reports the same fault for the same period, the run's row stands alone
    const r1 = await run(c.orgId, p.id, 1, "CALCULATED");
    await issue(c.orgId, r1.id, { code: "BANK_MISSING", severity: "CRITICAL", employeeId: a.id });
    const after = await rowsOf(c.payroll);
    expect(after.filter((r) => r.code === "BANK_MISSING").map((r) => r.source)).toEqual(["RUN_FINDING"]);
  });
});

describe("reconciliation findings and input issues", () => {
  it("shows an open critical reconciliation finding under 'Blocks sign-off' and not a resolved one", async () => {
    const c = await company(true);
    const p = await createPeriod(c.payroll, Y, 7);
    const r1 = await run(c.orgId, p.id, 1, "LOCKED");
    await db.reconciliationFinding.create({ data: { organizationId: c.orgId, runId: r1.id, category: "DUPLICATE_PAYMENT", description: "Invented detail", status: "OPEN", raisedBy: "Prob One", raisedByUserId: c.payroll.userId } });
    await db.reconciliationFinding.create({
      data: { organizationId: c.orgId, runId: r1.id, category: "SUSPECTED_FRAUD", description: "Invented detail", status: "RESOLVED", raisedBy: "Prob One", raisedByUserId: c.payroll.userId, resolvedBy: "Prob Two", resolvedByUserId: c.admin.userId, resolvedAt: new Date(), resolution: "Checked and cleared" },
    });
    const rows = (await rowsOf(c.payroll)).filter((r) => r.source === "RECONCILIATION");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ group: "BLOCKS_SIGN_OFF", severity: "CRITICAL", count: 1, unit: "finding", fixHref: `/payroll/runs/${r1.id}` });
    expect(JSON.stringify(rows[0])).not.toContain("Invented detail");
  });

  it("shows an open input issue as worth a look (it blocks nothing) and not a resolved one", async () => {
    const c = await company(true);
    const p = await createPeriod(c.payroll, Y, 7);
    await db.payrollInputIssue.create({ data: { organizationId: c.orgId, periodId: p.id, description: "Invented: client sent the list late", status: "OPEN", raisedBy: "Prob One", raisedByUserId: c.payroll.userId } });
    await db.payrollInputIssue.create({ data: { organizationId: c.orgId, periodId: p.id, description: "Invented: old one", status: "RESOLVED", raisedBy: "Prob One", raisedByUserId: c.payroll.userId, resolvedBy: "Prob Two", resolvedAt: new Date(), resolution: "Invented: sorted out" } });
    const rows = (await rowsOf(c.payroll)).filter((r) => r.source === "INPUT_ISSUE");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ group: "WORTH_A_LOOK", count: 1, unit: "input issue" });
    expect(JSON.stringify(rows[0])).not.toContain("client sent the list late");
  });
});

describe("invoicing", () => {
  const inv = async (ctx: Ctx) => (await rowsOf(ctx)).filter((r) => r.source === "INVOICING");

  it("shows nothing for a locked payroll with nothing to bill, even in a company with clients", async () => {
    const w = await billingWorld();
    const empty = await w.newRun(2026, 8); // a locked payroll with no client charge on it
    expect(empty.status).toBe("LOCKED");
    await createClient(w.t.ctx("COMPANY_ADMIN", null, 1), { name: `Prob Client ${uid()}` });
    expect(await inv(w.t.ctx("FINANCE", null, 1))).toEqual([]);
  });

  it("shows a payroll that nothing stops from being invoiced as 'worth a look', not as blocking", async () => {
    const w = await billingWorld();
    const run = await w.newRun(2026, 8);
    await w.addCharge(run, 4_000_000);
    const rows = await inv(w.t.ctx("FINANCE", null, 1));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ group: "WORTH_A_LOOK", severity: "INFO", count: 1, unit: "payroll", title: "Locked payrolls are ready to be invoiced", fixHref: "/finance/invoices" });
  });

  it("shows a payroll that Generate would refuse as blocking invoicing, with the reason's kind and its own words", async () => {
    const w = await billingWorld();
    const fin = w.t.ctx("FINANCE", null, 1);
    const run = await w.newRun(2026, 8);
    await w.addCharge(run, 4_000_000);
    const second = await w.newRun(2026, 9);
    await w.addCharge(second, 1_000_000);
    await installStandardTax(fin); // tax codes exist but no rate is approved yet
    const rows = await inv(fin);
    expect(rows).toHaveLength(1); // two payrolls, the same kind of refusal: one row
    expect(rows[0]).toMatchObject({ group: "BLOCKS_INVOICING", count: 2, unit: "payroll", title: "A tax rate is missing for invoicing", fixHref: "/accounting/tax-codes" });
    expect(rows[0].detail).toMatch(/No VAT rate is in force on 2026-08-31/);
  });

  it("does not show invoicing rows to someone who may view payroll but not manage payments", async () => {
    const w = await billingWorld();
    const run = await w.newRun(2026, 8);
    await w.addCharge(run, 4_000_000);
    expect(await inv(w.t.ctx("HR_ADMIN", null, 1))).toEqual([]);
    expect(await inv(w.t.ctx("AUDITOR", null, 1))).toEqual([]);
  });
});

describe("who sees it, and what it never does", () => {
  it("refuses anyone who may not view payroll", async () => {
    const c = await company(true);
    await expect(problemsFor(c.employee)).rejects.toThrow();
  });

  it("shows only the caller's own company", async () => {
    const mine = await company(true);
    const other = await company(true);
    const p = await createPeriod(other.payroll, Y, 7);
    const r1 = await run(other.orgId, p.id, 1, "CALCULATED");
    await issue(other.orgId, r1.id, { code: "BANK_MISSING", severity: "CRITICAL" });
    await db.payrollInputIssue.create({ data: { organizationId: other.orgId, periodId: p.id, description: "Invented", status: "OPEN", raisedBy: "x", raisedByUserId: other.payroll.userId } });
    expect(await rowsOf(mine.payroll)).toEqual([]);
    expect((await rowsOf(other.payroll)).length).toBeGreaterThan(0);
  });

  it("writes nothing, and gives the same page twice", async () => {
    const c = await company(false);
    const p = await createPeriod(c.payroll, Y, 7);
    const r1 = await run(c.orgId, p.id, 1, "CALCULATED");
    await person(c, "A");
    await issue(c.orgId, r1.id, { code: "BANK_MISSING", severity: "CRITICAL" });
    const counts = async () => ({
      runs: await db.payrollRun.count({ where: { organizationId: c.orgId } }),
      issues: await db.payrollValidationIssue.count({ where: { organizationId: c.orgId } }),
      people: await db.employee.count({ where: { organizationId: c.orgId } }),
      input: await db.payrollInputIssue.count({ where: { organizationId: c.orgId } }),
      audit: await db.auditLog.count({ where: { organizationId: c.orgId } }),
    });
    const before = await counts();
    const first = await problemsFor(c.payroll);
    const second = await problemsFor(c.payroll);
    expect(await counts()).toEqual(before);
    expect(second.groups).toEqual(first.groups);
    expect(first.headline).toBe(second.headline);
  });
});

describe("the dashboard card", () => {
  it("serves the page up to a minute old, then a fresh one", async () => {
    const c = await company(false);
    const t0 = Date.now();
    const first = await problemsForCard(c.payroll, t0);
    expect(first.groups.flatMap((g) => g.rows)).toHaveLength(4);
    const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
    await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, c.orgId)); // the four rule books are now in place
    expect(await problemsForCard(c.payroll, t0 + 59_000)).toBe(first); // still the page from a minute ago
    expect((await problemsForCard(c.payroll, t0 + 61_000)).groups).toEqual([]); // fresh
    expect((await problemsFor(c.payroll)).groups).toEqual([]); // the page itself is never cached
  });

  it("keeps one entry per company and role, and refuses anyone who may not view payroll", async () => {
    const a = await company(false);
    const b = await company(true);
    const t0 = Date.now();
    expect((await problemsForCard(a.payroll, t0)).groups).not.toEqual([]);
    expect((await problemsForCard(b.payroll, t0)).groups).toEqual([]);
    await expect(problemsForCard(a.employee, t0)).rejects.toThrow();
  });
});
