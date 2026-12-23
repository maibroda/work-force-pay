import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { can, type Role } from "@/lib/auth/permissions";

import { createEmployee } from "@/server/services/employees";
import { attritionReport } from "@/server/services/attrition";
import { approveMovement, createMovement } from "@/server/services/operations";
import { retentionReport } from "@/server/services/hire-retention";
import { another, isolatedOrg, uid } from "../helpers";

/**
 * HR analytics, PIECE A3 (the founder's choices of 2026-12-03): turnover and retention on top of the Attrition report. New-hire retention by start-month cohort (30, 60, 90, 180 and 365 days),
 * a month-by-month table of leavers beside the people who MOVED (approved permanent, client and location transfers), and the proof that a transfer is never counted as an exit. Read-only; needs
 * analytics.view. "Today" is fixed at 2026-10-15 so every figure is exact. All people are invented.
 *
 * Cohorts (direct employees, by start month; a consultant and an intern are counted apart):
 *   March 2026 (start 10 March): six permanent; leavers on 30 Mar, 9 May, 18 Jun and 7 Aug; two still employed. Plus a consultant (excluded).
 *   May 2026 (start 5 May): five: one left 1 Jun; one marked terminated with no exit date (unknown); one with no contract (direct, flagged); two permanent still employed.
 *   July 2026 (start 1 Jul): two hires, one left 10 Jul (under five: counts, no percentage).
 *   October 2026 (start 1 Oct): three hires and an intern; no mark has been reached.
 */
const TODAY = "2026-10-15";
const day = (s: string) => new Date(`${s}T00:00:00Z`);

async function world() {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN");
  const analyst = t.ctx("COMPANY_ADMIN");
  const mk = (name: string, employmentDate: string) => createEmployee(hr, { firstName: name, lastName: "Zzperson", employmentDate, categoryId: t.officeId } as never);
  const contract = (emp: { id: string }, type: "PERMANENT" | "CONSULTANT" | "INTERNSHIP", startDate: string) =>
    db.employmentContract.create({ data: { organizationId: t.org.id, contractNumber: `C-${uid()}${uid()}`, employeeId: emp.id, type, jobTitle: "Role", createdBy: "test", startDate: day(startDate) } });
  const left = async (emp: { id: string }, lwd: string, status = "RESIGNED", exitType = "RESIGNATION") => {
    await db.exitRecord.create({ data: { organizationId: t.org.id, employeeId: emp.id, exitType, noticeDate: day(lwd), lastWorkingDate: day(lwd), reason: "Not used", status: "APPROVED", initiatedBy: "test", reasonCategory: "BETTER_PAY" } as never });
    await db.employee.update({ where: { id: emp.id }, data: { exitDate: day(lwd), status } as never });
  };
  const perm = async (name: string, start: string, exit?: string) => {
    const e = await mk(name, start);
    await contract(e, "PERMANENT", start);
    if (exit) await left(e, exit);
    return e;
  };

  // March 2026 cohort
  const march = [await perm("March1", "2026-03-10", "2026-03-30"), await perm("March2", "2026-03-10", "2026-05-09"), await perm("March3", "2026-03-10", "2026-06-18"), await perm("March4", "2026-03-10", "2026-08-07"), await perm("March5", "2026-03-10"), await perm("March6", "2026-03-10")];
  const consultant = await mk("Consultant", "2026-03-12");
  await contract(consultant, "CONSULTANT", "2026-03-12");
  await left(consultant, "2026-05-20", "EXITED", "END_OF_CONTRACT"); // an approved exit that is not a direct employee's
  // an exit still waiting for approval for someone who is still on the register
  await db.exitRecord.create({ data: { organizationId: t.org.id, employeeId: march[4].id, exitType: "RESIGNATION", noticeDate: day("2026-06-20"), lastWorkingDate: day("2026-06-20"), reason: "Not used", status: "PENDING", initiatedBy: "test", reasonCategory: "BETTER_PAY" } as never });

  // May 2026 cohort
  await perm("May1", "2026-05-05", "2026-06-01");
  const odd = await perm("May2", "2026-05-05");
  await db.employee.update({ where: { id: odd.id }, data: { status: "TERMINATED" } }); // marked as gone, no exit date
  await mk("May3", "2026-05-05"); // no contract
  await perm("May4", "2026-05-05");
  await perm("May5", "2026-05-05");

  // July 2026 cohort
  await perm("July1", "2026-07-01", "2026-07-10");
  await perm("July2", "2026-07-01");

  // October 2026 cohort
  for (const n of ["Oct1", "Oct2", "Oct3"]) await perm(n, "2026-10-01");
  const intern = await mk("Intern", "2026-10-01");
  await contract(intern, "INTERNSHIP", "2026-10-01");

  return { t, hr, analyst, march };
}

/** A client, a contract and two beats, for movements. */
async function sites(orgId: string) {
  const client = await db.client.create({ data: { organizationId: orgId, code: `C${uid()}${uid()}`, name: `Client ${uid()}` } });
  const con = await db.contract.create({ data: { organizationId: orgId, clientId: client.id, contractNumber: `K-${uid()}${uid()}`, name: "Guarding", startDate: day("2026-01-01") } });
  const beat = (name: string) => db.beat.create({ data: { organizationId: orgId, clientId: client.id, contractId: con.id, code: `B${uid()}${uid()}`, name } });
  return { client, con, one: await beat("Beat One"), two: await beat("Beat Two") };
}

const marks = (r: Awaited<ReturnType<typeof retentionReport>>, cohort: string) => r.cohorts.find((c) => c.cohort === cohort)!;
const codes = (r: Awaited<ReturnType<typeof retentionReport>>) => r.quality.map((q) => q.code);

describe("who may open it", () => {
  it("needs analytics.view, exactly as the other analytics pages do: every role without it is refused", async () => {
    const t = await isolatedOrg();
    const roles: Role[] = ["SUPER_ADMIN", "COMPANY_ADMIN", "HR_ADMIN", "HR_OFFICER", "OPERATIONS", "PAYROLL_ADMIN", "FINANCE", "AUDITOR", "SUPERVISOR", "EMPLOYEE", "CLIENT_APPROVER", "CLIENT_HR", "SALES_REP"];
    for (const r of roles) {
      if (can(r, "analytics.view")) await expect(retentionReport(t.ctx(r), "2026-10", TODAY), r).resolves.toBeTruthy();
      else await expect(retentionReport(t.ctx(r), "2026-10", TODAY), r).rejects.toThrow(/permission/);
    }
  });

  it("refuses a month that is not a real one, and a month that has not started", async () => {
    const t = await isolatedOrg();
    await expect(retentionReport(t.ctx("COMPANY_ADMIN"), "2026-13", TODAY)).rejects.toThrow(/month/i);
    await expect(retentionReport(t.ctx("COMPANY_ADMIN"), "2026-11", TODAY)).rejects.toThrow(/not started|future/i);
  });
});

describe("new-hire retention by start month", () => {
  it("shows twelve start months ending at the month chosen, oldest first", async () => {
    const w = await world();
    const r = await retentionReport(w.analyst, "2026-10", TODAY);
    expect(r.cohorts.map((c) => c.cohort)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"]);
  });

  it("counts, for the March cohort, who was still employed at 30, 60, 90 and 180 days, and says 'not yet' for 365", async () => {
    const w = await world();
    const c = marks(await retentionReport(w.analyst, "2026-10", TODAY), "2026-03");
    expect(c).toMatchObject({ hires: 6, shown: true });
    expect([30, 60, 90, 180].map((m) => [m, c.marks[m as 30].retained, c.marks[m as 30].left, c.marks[m as 30].ratePct])).toEqual([
      [30, 5, 1, 83.3],
      [60, 4, 2, 66.7], // the leaver on 9 May is gone ON the 60-day mark day
      [90, 4, 2, 66.7],
      [180, 2, 4, 33.3], // by 6 September four of the six had gone: 30 Mar, 9 May, 18 Jun and 7 Aug
    ]);
    expect(c.marks[365]).toMatchObject({ measurable: false, retained: 0, left: 0, ratePct: null });
  });

  it("keeps someone marked as gone with no exit date out of both retained and left, and someone with no contract in as a direct employee, both flagged", async () => {
    const w = await world();
    const r = await retentionReport(w.analyst, "2026-10", TODAY);
    const may = marks(r, "2026-05");
    expect(may.hires).toBe(5);
    expect(may.marks[30]).toMatchObject({ retained: 3, left: 1, unknown: 1, ratePct: 75 });
    expect(may.unknownType).toBe(1);
    expect(may.marks[180].measurable).toBe(false);
    expect(codes(r)).toEqual(expect.arrayContaining(["STATUS_WITHOUT_EXIT_DATE", "UNKNOWN_TYPE"]));
  });

  it("shows a cohort of under five hires with its counts and no percentage, and a cohort with no mark reached with no figure", async () => {
    const w = await world();
    const r = await retentionReport(w.analyst, "2026-10", TODAY);
    const july = marks(r, "2026-07");
    expect(july).toMatchObject({ hires: 2, shown: false });
    expect(july.marks[30]).toMatchObject({ retained: 1, left: 1, ratePct: null });
    const oct = marks(r, "2026-10");
    expect(oct).toMatchObject({ hires: 3, shown: false });
    expect(oct.marks[30]).toMatchObject({ measurable: false, retained: 0, left: 0, ratePct: null });
  });

  it("always shows the overall row, adding up only the cohorts that have reached each mark", async () => {
    const w = await world();
    const r = await retentionReport(w.analyst, "2026-10", TODAY);
    expect(r.overall.hires).toBe(16); // 6 + 5 + 2 + 3
    expect(r.overall.marks[30]).toMatchObject({ measurable: true, retained: 9, left: 3, unknown: 1, ratePct: 75 }); // March, May and July
    expect(r.overall.marks[180]).toMatchObject({ measurable: true, retained: 2, left: 4, ratePct: 33.3 }); // March only
    expect(r.overall.marks[365]).toMatchObject({ measurable: false, ratePct: null });
  });

  it("leaves consultants and interns out and says how many", async () => {
    const w = await world();
    const r = await retentionReport(w.analyst, "2026-10", TODAY);
    expect(r.excludedSeparate).toBe(2); // the March consultant and the October intern
    expect(codes(r)).toContain("SEPARATE_EXCLUDED");
  });
});

describe("leavers and people who moved, by month", () => {
  it("counts approved exits of direct employees by last working day; never a consultant's, a pending exit, or one outside the twelve months", async () => {
    const w = await world();
    const r = await retentionReport(w.analyst, "2026-10", TODAY);
    const by = Object.fromEntries(r.months.map((m) => [m.month, m.leavers]));
    expect(by).toMatchObject({ "2026-03": 1, "2026-05": 1, "2026-06": 2, "2026-07": 1, "2026-08": 1, "2026-04": 0, "2026-10": 0 });
    expect(r.totals.leavers).toBe(6);
    expect(r.months).toHaveLength(12);
  });

  it("counts approved permanent, client and location transfers by effective date, and not temporary ones, reliefs, replacements, shift changes, pending ones or ones outside the twelve months", async () => {
    const w = await world();
    const s = await sites(w.t.org.id);
    const mover = w.march[5];
    const move = (movementType: string, effective: string, status: string) =>
      db.staffMovement.create({
        data: {
          organizationId: w.t.org.id, employeeId: mover.id, movementType, toClientId: s.client.id, toContractId: s.con.id, toBeatId: s.two.id,
          movementDate: day(effective), effectiveDate: day(effective), reason: "Test move", requestedBy: "test", status,
        } as never,
      });
    await move("PERMANENT_TRANSFER", "2026-06-15", "APPROVED");
    await move("CLIENT_TRANSFER", "2026-06-20", "APPROVED");
    await move("LOCATION_TRANSFER", "2026-08-03", "APPROVED");
    await move("PERMANENT_TRANSFER", "2026-08-10", "PENDING"); // not approved
    await move("TEMPORARY_TRANSFER", "2026-08-12", "APPROVED");
    await move("RELIEF", "2026-08-13", "APPROVED");
    await move("REPLACEMENT", "2026-08-14", "APPROVED");
    await move("SHIFT_CHANGE", "2026-09-01", "APPROVED");
    await move("PERMANENT_TRANSFER", "2024-01-10", "APPROVED"); // outside the twelve months
    const r = await retentionReport(w.analyst, "2026-10", TODAY);
    const by = Object.fromEntries(r.months.map((m) => [m.month, m.moved]));
    expect(by).toMatchObject({ "2026-06": 2, "2026-08": 1, "2026-07": 0, "2026-09": 0 });
    expect(r.totals.moved).toBe(3);
  });
});

describe("a transfer is never an exit", () => {
  it("an approved location transfer leaves the employee's status, exit date and exit records alone, adds nothing to leavers or to the Attrition report, and adds one to 'moved'", async () => {
    const t = await isolatedOrg();
    const hr = t.ctx("HR_ADMIN");
    const ops = t.ctx("COMPANY_ADMIN");
    const s = await sites(t.org.id);
    const emp = await createEmployee(hr, { firstName: "Mover", lastName: "Zzperson", employmentDate: "2026-01-05", categoryId: t.guardId } as never);
    await db.employmentContract.create({ data: { organizationId: t.org.id, contractNumber: `C-${uid()}${uid()}`, employeeId: emp.id, type: "PERMANENT", jobTitle: "Guard", createdBy: "test", startDate: day("2026-01-05") } });
    const beforeRetention = await retentionReport(ops, "2026-10", TODAY);
    const beforeAttrition = await attritionReport(ops, "2026-10-01", "2026-10-31");
    expect(beforeRetention.totals).toEqual({ leavers: 0, moved: 0 });

    const raised = await createMovement(ops, { employeeId: emp.id, toBeatId: s.one.id, movementType: "LOCATION_TRANSFER", movementDate: "2026-10-05", effectiveDate: "2026-10-05", reason: "Test move" });
    const mv = await approveMovement(another(ops), raised.id);
    expect(mv.status).toBe("APPROVED");

    const after = await db.employee.findUniqueOrThrow({ where: { id: emp.id } });
    expect(after.status).toBe("ACTIVE");
    expect(after.exitDate).toBeNull();
    expect(await db.exitRecord.count({ where: { employeeId: emp.id } })).toBe(0);

    const afterRetention = await retentionReport(ops, "2026-10", TODAY);
    expect(afterRetention.totals).toEqual({ leavers: 0, moved: 1 });
    const afterAttrition = await attritionReport(ops, "2026-10-01", "2026-10-31");
    expect(afterAttrition.leavers).toBe(beforeAttrition.leavers);
    expect(afterAttrition.headcountEnd).toBe(beforeAttrition.headcountEnd);
    // and the hire is still counted as retained at every mark that has been reached
    expect(marks(afterRetention, "2026-01").marks[90]).toMatchObject({ retained: 1, left: 0 });
  });
});

describe("one company never sees another's figures", () => {
  it("an empty company next to a full one shows nothing of it", async () => {
    await world();
    const other = await isolatedOrg();
    const r = await retentionReport(other.ctx("COMPANY_ADMIN"), "2026-10", TODAY);
    expect(r.overall.hires).toBe(0);
    expect(r.excludedSeparate).toBe(0);
    expect(r.totals).toEqual({ leavers: 0, moved: 0 });
    expect(r.cohorts.every((c) => c.hires === 0)).toBe(true);
  });
});

describe("what it never shows", () => {
  it("holds no name, no employee number and no individual figure, and claims no cause", async () => {
    const w = await world();
    const text = JSON.stringify(await retentionReport(w.analyst, "2026-10", TODAY));
    expect(text).not.toMatch(/Zzperson|March\d|May\d|July\d|Oct\d|Intern\b|Consultant\b.*Zzperson|EMP-\d/);
    expect(text).not.toMatch(/\bcaused\b|\bon target\b|\bon track\b/i);
  });
});
