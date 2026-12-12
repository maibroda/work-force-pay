import { describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { addDays } from "@/lib/dates";
import { isolatedOrg } from "../helpers";
import { updateHrPolicy } from "@/server/services/hr-policy";
import { addCandidate, approveRequisition, createRequisition } from "@/server/services/recruitment";
import { anonymizeStaleCandidates, runRetentionForAllOrgs } from "@/server/services/retention";

/**
 * The scheduled retention job (/api/cron/data-retention) runs for EVERY company. It used to open each company in turn (the company, its HR policy, its legal holds and its candidates:
 * several database calls each, thousands of companies in a long test run) even when nothing in that company was due. It now reads the policies, the live holds and the oldest
 * parked candidate of every company in a few bulk queries, answers at once for a company with nothing to do, and runs the full per-company routine only for a company that has
 * something due (or has no HR policy row yet, which that routine creates). These tests pin both halves: the answer for every kind of company is EXACTLY what the per-company routine gives,
 * and a company with nothing to do is no longer opened one by one.
 */

type Org = Awaited<ReturnType<typeof isolatedOrg>>;
const daysAgo = (n: number) => addDays(new Date(), -n);

async function withRequisition(t: Org) {
  const req = await createRequisition(t.ctx("HR_ADMIN"), { title: "Guard", categoryId: t.guardId, departmentId: t.deptId, headcount: 5, employmentType: "PERMANENT", justification: "Retention test" });
  await approveRequisition(t.ctx("COMPANY_ADMIN"), req.id);
  return req.id;
}

/** A rejected candidate parked since `since`. */
async function rejectedSince(t: Org, reqId: string, first: string, since: Date) {
  const c = await addCandidate(t.ctx("HR_ADMIN"), { requisitionId: reqId, firstName: first, lastName: "Applicant", email: `${first.toLowerCase()}@mail.test`, notes: "Test note" });
  await db.candidate.update({ where: { id: c.id }, data: { stage: "REJECTED", stageChangedAt: since, rejectionReason: "Not a fit for the role" } });
  return c.id;
}

const policyMonths = (t: Org, months: number) => updateHrPolicy(t.ctx("HR_ADMIN"), { candidateRetentionMonths: months });

const hold = (t: Org, over: Record<string, unknown>) =>
  db.retentionHold.create({ data: { organizationId: t.org.id, scope: "COMPANY", reason: "Test hold for the retention job", reviewOn: addDays(new Date(), 60), placedByUserId: "test-user", placedBy: "Test", ...over } as never });

/** One company of each kind the job has to tell apart. */
async function kinds() {
  const noPolicy = await isolatedOrg(); // no HR policy row yet: the per-company routine makes one
  await db.hrPolicy.deleteMany({ where: { organizationId: noPolicy.org.id } });

  const off = await isolatedOrg(); // retention switched off, with a candidate that would otherwise be due
  const offReq = await withRequisition(off);
  await rejectedSince(off, offReq, "Offcase", daysAgo(900));
  await policyMonths(off, 0);

  const categoryHold = await isolatedOrg(); // a legal hold on unsuccessful applicants
  const catReq = await withRequisition(categoryHold);
  await rejectedSince(categoryHold, catReq, "Catheld", daysAgo(900));
  await policyMonths(categoryHold, 24);
  await hold(categoryHold, { scope: "CATEGORY", category: "UNSUCCESSFUL_APPLICANTS" });

  const companyHold = await isolatedOrg(); // a legal hold on the whole company
  const coReq = await withRequisition(companyHold);
  await rejectedSince(companyHold, coReq, "Coheld", daysAgo(900));
  await policyMonths(companyHold, 24);
  await hold(companyHold, { scope: "COMPANY" });

  const notBlocking = await isolatedOrg(); // a released hold: it does not block, and nobody is due
  await policyMonths(notBlocking, 24);
  await hold(notBlocking, { scope: "CATEGORY", category: "UNSUCCESSFUL_APPLICANTS", releasedAt: new Date() });

  const quiet = await isolatedOrg(); // a recent rejection: nothing due
  const quietReq = await withRequisition(quiet);
  await rejectedSince(quiet, quietReq, "Recent", daysAgo(100));
  await policyMonths(quiet, 24);

  const due = await isolatedOrg(); // a rejection long past the 24 months
  const dueReq = await withRequisition(due);
  const dueCandidate = await rejectedSince(due, dueReq, "Overdue", daysAgo(800));
  await policyMonths(due, 24);

  return { noPolicy, off, categoryHold, companyHold, notBlocking, quiet, due, dueCandidate };
}

const nothingToDo = (k: Awaited<ReturnType<typeof kinds>>) => [k.off, k.categoryHold, k.companyHold, k.notBlocking, k.quiet];

describe("the scheduled retention job over every company", () => {
  it("gives each kind of company exactly the answer the per-company routine gives", async () => {
    const k = await kinds();
    const byName = new Map((await runRetentionForAllOrgs()).map((r) => [r.organization, r]));

    expect(byName.get(k.off.org.name)).toMatchObject({ anonymized: 0, skipped: expect.stringMatching(/switched off/) });
    expect(byName.get(k.categoryHold.org.name)).toMatchObject({ anonymized: 0, skipped: expect.stringMatching(/legal hold/) });
    expect(byName.get(k.companyHold.org.name)).toMatchObject({ anonymized: 0, skipped: expect.stringMatching(/legal hold/) });
    expect(byName.get(k.notBlocking.org.name)).toMatchObject({ anonymized: 0, skipped: expect.stringMatching(/No candidate has passed/) });
    expect(byName.get(k.quiet.org.name)).toMatchObject({ anonymized: 0, skipped: expect.stringMatching(/No candidate has passed/) });
    expect(byName.get(k.noPolicy.org.name)).toMatchObject({ anonymized: 0, skipped: expect.stringMatching(/No candidate has passed/) });
    expect(byName.get(k.due.org.name)).toEqual({ organization: k.due.org.name, anonymized: 1 });

    // for every company that had nothing to do, the per-company routine (still used by "run now") says the very same thing
    for (const t of [...nothingToDo(k), k.noPolicy]) expect(await anonymizeStaleCandidates(t.org.id), t.org.name).toEqual(byName.get(t.org.name));
  });

  it("still anonymises the company that has something due, and nobody else's candidates", async () => {
    const k = await kinds();
    await runRetentionForAllOrgs();
    expect((await db.candidate.findUniqueOrThrow({ where: { id: k.dueCandidate } })).anonymizedAt).not.toBeNull();
    for (const t of [k.off, k.categoryHold, k.companyHold, k.quiet]) {
      const left = await db.candidate.findMany({ where: { organizationId: t.org.id } });
      expect(left.every((c) => c.anonymizedAt === null), t.org.name).toBe(true);
    }
  });

  it("still gives a company without an HR policy its default one, as the per-company routine always did", async () => {
    const k = await kinds();
    expect(await db.hrPolicy.count({ where: { organizationId: k.noPolicy.org.id } })).toBe(0);
    await runRetentionForAllOrgs();
    expect(await db.hrPolicy.count({ where: { organizationId: k.noPolicy.org.id } })).toBe(1);
  });

  it("does not open a company one by one when nothing in it is due", async () => {
    const k = await kinds();
    const opened = vi.spyOn(db.organization, "findUniqueOrThrow");
    try {
      await runRetentionForAllOrgs();
      const openedIds = new Set(opened.mock.calls.map((c) => (c[0] as { where: { id?: string } }).where.id));
      for (const t of nothingToDo(k)) expect(openedIds.has(t.org.id), `${t.org.name} was opened one by one`).toBe(false);
      expect(openedIds.has(k.due.org.id)).toBe(true); // the company with something due still gets the full routine
      expect(openedIds.has(k.noPolicy.org.id), "a company with no policy row was opened one by one").toBe(false); // its default policy row is made in bulk, with the others
    } finally {
      opened.mockRestore();
    }
  });
});
