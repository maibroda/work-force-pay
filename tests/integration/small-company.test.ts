import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => undefined) }));

import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { enableBureau, onboardClient } from "@/server/services/bureau";
import { approveRun, reviewRun, submitForApproval } from "@/server/services/payroll";
import { createUser, setUserActive } from "@/server/services/users";
import { mayReviewOwnPayroll, payrollControlPeople, payrollControlStaff, smallCompanyFor } from "@/server/services/payroll-staff";
import { isolatedOrg, uid } from "../helpers";

/**
 * Payroll governance step 2b: in a small company (two or fewer active payroll-control users) the person who prepared a payroll may also review it;
 * the payroll is then marked as self-reviewed and someone else must approve it. In any larger company the preparer still cannot review. New companies
 * onboarded by a bureau require review by default. Every person and company here is invented.
 */
const day = (s: string) => new Date(`${s}T00:00:00Z`);

async function person(orgId: string, role: Ctx["role"], label: string, extra: { active?: boolean; accessEndsOn?: Date } = {}) {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@small.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x", ...extra } });
  const ctx: Ctx = { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
  return ctx;
}

/** A company whose real users are `roles`, with a July payroll calculated by the first person. Review is required. */
async function world(roles: Ctx["role"][] = ["PAYROLL_ADMIN", "FINANCE"]) {
  const t = await isolatedOrg();
  await db.organization.update({ where: { id: t.org.id }, data: { payrollReviewRequired: true } });
  const people: Ctx[] = [];
  for (const [i, role] of roles.entries()) people.push(await person(t.org.id, role, `p${i + 1}`));
  const [prep, other] = people;
  const period = await db.payrollPeriod.create({ data: { organizationId: t.org.id, name: "2026-07", year: 2026, month: 7, startDate: day("2026-07-01"), endDate: day("2026-07-31") } });
  const run = await db.payrollRun.create({ data: { organizationId: t.org.id, periodId: period.id, runNumber: 1, status: "CALCULATED", employeeCount: 0, calculatedBy: prep.name, preparedByUserIds: [prep.userId] } });
  const row = () => db.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
  return { t, people, prep, other, run, row };
}

describe("counting a company's payroll-control users", () => {
  it("counts active people whose role can run, review, approve, lock or pay a payroll, and nobody else", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE"]);
    expect((await smallCompanyFor(w.t.org.id)).count).toBe(2);
    for (const role of ["HR_ADMIN", "AUDITOR", "EMPLOYEE", "OPERATIONS"] as const) await person(w.t.org.id, role, role);
    const s = await smallCompanyFor(w.t.org.id);
    expect(s).toMatchObject({ count: 2, eligible: true });
  });

  it("stops being small at a third, and is small again when that person is switched off", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE"]);
    const third = await person(w.t.org.id, "COMPANY_ADMIN", "admin");
    expect(await smallCompanyFor(w.t.org.id)).toMatchObject({ count: 3, eligible: false });
    await db.user.update({ where: { id: third.userId }, data: { active: false } });
    expect(await smallCompanyFor(w.t.org.id)).toMatchObject({ count: 2, eligible: true });
  });

  it("does not count a switched-off person or one whose access has ended, but does count one whose access ends later", async () => {
    const t = await isolatedOrg();
    await person(t.org.id, "PAYROLL_ADMIN", "a");
    await person(t.org.id, "FINANCE", "off", { active: false });
    await person(t.org.id, "FINANCE", "ended", { accessEndsOn: day("2020-01-01") });
    expect((await smallCompanyFor(t.org.id)).count).toBe(1);
    await person(t.org.id, "FINANCE", "later", { accessEndsOn: day("2099-01-01") });
    expect((await smallCompanyFor(t.org.id)).count).toBe(2);
  });

  it("never counts another company's people", async () => {
    const a = await world(["PAYROLL_ADMIN", "FINANCE"]);
    const b = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    expect((await smallCompanyFor(a.t.org.id)).count).toBe(2);
    expect((await smallCompanyFor(b.t.org.id)).count).toBe(3);
  });

  it("lists who they are (names and roles) for the owner's control report", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE"]);
    const staff = await payrollControlStaff(w.t.org.id);
    expect(staff.map((s) => s.role).sort()).toEqual(["FINANCE", "PAYROLL_ADMIN"]);
    expect(staff.every((s) => s.name.length > 0 && s.id.length > 0)).toBe(true);
  });
});

describe("a preparer reviewing their own payroll", () => {
  it("is allowed in a small company, is marked as self-reviewed in the record and the audit log, and the same person still cannot approve it", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE"]);
    await reviewRun(w.prep, w.run.id);
    const r = await w.row();
    expect(r).toMatchObject({ status: "REVIEWED", reviewedByUserId: w.prep.userId, selfReviewed: true });
    const audit = await db.auditLog.findFirstOrThrow({ where: { organizationId: w.t.org.id, entityId: w.run.id, action: "PAYROLL_REVIEWED" } });
    expect(JSON.stringify(audit.newValue)).toContain("selfReviewed");
    await submitForApproval(w.prep, w.run.id);
    await expect(approveRun(w.prep, w.run.id)).rejects.toThrow(); // the Payroll Administrator holds no approval right, and would be barred as preparer and submitter anyway
    await approveRun(w.other, w.run.id, { examination: "Read the register, the variance explanations and the net pay list." });
    expect((await w.row()).status).toBe("APPROVED");
  });

  it("is refused in a company with three payroll-control users, as before", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE", "COMPANY_ADMIN"]);
    await expect(reviewRun(w.prep, w.run.id)).rejects.toThrow(/prepared/i);
    expect((await w.row()).status).toBe("CALCULATED");
  });

  it("is refused again as soon as the company is no longer small", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE"]);
    await person(w.t.org.id, "COMPANY_ADMIN", "admin");
    await expect(reviewRun(w.prep, w.run.id)).rejects.toThrow(/prepared/i);
  });

  it("needs the review permission: a Company Administrator who prepared the payroll still cannot review it", async () => {
    const w = await world(["COMPANY_ADMIN", "FINANCE"]);
    await expect(reviewRun(w.prep, w.run.id)).rejects.toThrow();
    expect((await w.row()).status).toBe("CALCULATED");
  });

  it("needs the person to be one of the company's own counted users (not bureau staff or a made-up sign-in)", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE"]);
    const stranger = w.t.ctx("PAYROLL_ADMIN", null, 9);
    await db.payrollRun.update({ where: { id: w.run.id }, data: { preparedByUserIds: [stranger.userId] } });
    await expect(reviewRun(stranger, w.run.id)).rejects.toThrow(/prepared/i);
  });

  it("is not recorded as a self-review when someone else reviewed it", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE"]);
    await reviewRun(w.other, w.run.id);
    expect(await w.row()).toMatchObject({ status: "REVIEWED", selfReviewed: false });
  });

  it("cannot be approved by the person who reviewed it themselves, even if they were somehow an approver and the list of preparers no longer named them", async () => {
    const w = await world(["PAYROLL_ADMIN", "FINANCE"]);
    await reviewRun(w.prep, w.run.id);
    await submitForApproval(w.prep, w.run.id);
    // set up the case the guard is for: a self-reviewed payroll whose reviewer is the Finance user, who is neither on the preparers' list nor the submitter
    await db.payrollRun.update({ where: { id: w.run.id }, data: { preparedByUserIds: [], reviewedByUserId: w.other.userId, reviewedBy: w.other.name } });
    await expect(approveRun(w.other, w.run.id)).rejects.toThrow(/reviewed this payroll yourself/i);
    expect((await w.row()).status).toBe("PENDING_APPROVAL");
  });
});

describe("changes to who can run payroll are logged", () => {
  it("writes an entry when a user who can run payroll is added or switched off, and none for people who cannot", async () => {
    const t = await isolatedOrg();
    const admin = await person(t.org.id, "COMPANY_ADMIN", "admin");
    await person(t.org.id, "PAYROLL_ADMIN", "prep");
    const logged = () => db.auditLog.findMany({ where: { organizationId: t.org.id, action: "PAYROLL_SMALL_COMPANY_CHANGED" }, orderBy: { createdAt: "asc" } });
    await createUser(admin, { name: "An HR person", email: `hr.${uid()}@small.test`, role: "HR_ADMIN", password: "Password123!" });
    expect(await logged()).toHaveLength(0);
    const fin = await createUser(admin, { name: "A finance person", email: `fin.${uid()}@small.test`, role: "FINANCE", password: "Password123!" });
    let entries = await logged();
    expect(entries).toHaveLength(1);
    expect(entries[0].newValue).toMatchObject({ before: { count: 2, eligible: true }, after: { count: 3, eligible: false } });
    await setUserActive(admin, fin.id, false);
    entries = await logged();
    expect(entries).toHaveLength(2);
    expect(entries[1].newValue).toMatchObject({ before: { count: 3, eligible: false }, after: { count: 2, eligible: true } });
  });
});

describe("review required by default for new companies", () => {
  it("a client onboarded by a bureau requires review; a company made any other way keeps the database default (off)", async () => {
    const t = await isolatedOrg();
    expect((await db.organization.findUniqueOrThrow({ where: { id: t.org.id } })).payrollReviewRequired).toBe(false);
    const founder = await person(t.org.id, "COMPANY_ADMIN", "founder");
    await enableBureau(founder);
    const { client } = await onboardClient(founder, { name: "Acme Ltd", code: `P${uid()}`, package: "ENTERPRISE", startDate: "2026-01-01", termMonths: 12 } as never);
    expect((await db.organization.findUniqueOrThrow({ where: { id: client.id } })).payrollReviewRequired).toBe(true);
  });
});

/**
 * The founder's decision of 2026-12-11: the platform administrator and genuinely external people do not count towards a company's payroll-control users. Only active, internal
 * people of THIS company whose role holds a payroll-control permission do.
 */
describe("who is left out of the count", () => {
  it("does not count the platform administrator, so they cannot make a small company look large", async () => {
    const t = await isolatedOrg();
    await person(t.org.id, "PAYROLL_ADMIN", "a");
    await person(t.org.id, "FINANCE", "b");
    await person(t.org.id, "SUPER_ADMIN", "platform");
    expect(await smallCompanyFor(t.org.id)).toMatchObject({ count: 2, eligible: true });
  });

  it("does not count an external accountant or consultant, even one who holds the Finance role", async () => {
    const t = await isolatedOrg();
    await person(t.org.id, "PAYROLL_ADMIN", "a");
    await db.user.create({ data: { organizationId: t.org.id, email: `acct.${uid()}@small.test`, name: "Outsourced accountant", role: "FINANCE", passwordHash: "x", external: true, accessEndsOn: day("2099-01-01") } });
    const s = await smallCompanyFor(t.org.id);
    expect(s).toMatchObject({ count: 1, eligible: true });
    expect(s.staff.map((p) => p.name)).not.toContain("Outsourced accountant");
  });

  it("does not let an external person or the platform administrator review their own payroll, and a payroll user who is internal still can in a small company", async () => {
    const t = await isolatedOrg();
    const internal = await person(t.org.id, "PAYROLL_ADMIN", "a");
    const platform = await person(t.org.id, "SUPER_ADMIN", "platform");
    const outsider = await db.user.create({ data: { organizationId: t.org.id, email: `acct.${uid()}@small.test`, name: "Outsourced accountant", role: "FINANCE", passwordHash: "x", external: true, accessEndsOn: day("2099-01-01") } });
    expect(await mayReviewOwnPayroll(t.org.id, internal.userId)).toBe(true);
    expect(await mayReviewOwnPayroll(t.org.id, platform.userId)).toBe(false);
    expect(await mayReviewOwnPayroll(t.org.id, outsider.id)).toBe(false);
  });

  it("lists everyone who holds a payroll-control role with the reason they are left out, so the owner can see them (the platform administrator is listed, and never counted)", async () => {
    const t = await isolatedOrg();
    await person(t.org.id, "PAYROLL_ADMIN", "a");
    await person(t.org.id, "SUPER_ADMIN", "platform");
    await db.user.create({ data: { organizationId: t.org.id, email: `acct.${uid()}@small.test`, name: "Outsourced accountant", role: "FINANCE", passwordHash: "x", external: true, accessEndsOn: day("2099-01-01") } });
    await person(t.org.id, "FINANCE", "off", { active: false });
    const all = await payrollControlPeople(t.org.id);
    expect(all.map((p) => [p.role, p.counted]).sort()).toEqual([["FINANCE", false], ["PAYROLL_ADMIN", true], ["SUPER_ADMIN", false]]);
    expect(all.find((p) => p.role === "SUPER_ADMIN")?.reason).toMatch(/platform administrator/i);
    expect(all.find((p) => p.name === "Outsourced accountant")?.reason).toMatch(/external/i);
  });
});
