import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createEmployee } from "@/server/services/employees";
import { isolatedOrg, uid } from "../helpers";

/**
 * Bulk onboarding 3b-4, the database part only (docs/plans/bulk-onboarding-3b4-guards-posting.md, section 4; migration 20270224090000_onboarding_staff_posting). The migration is ADDITIVE and nothing in
 * the application uses it yet: this test shows the new shapes exist and behave, and that nothing already there changed (a new company has the new switch OFF; a change request has no batch link unless one
 * is given). The posting step itself, its checks and its refusals come in later steps with their own tests. Runs in a company of its own; invented data only.
 */
async function aBatch(orgId: string, status?: "STAFF_POSTING" | "STAFF_POST_FAILED" | "STAFF_POSTED") {
  const tag = uid();
  return db.onboardingBatch.create({
    data: {
      organizationId: orgId, fileName: `schema-${tag}.xlsx`, fileSize: 10, fileSha256: `sha-${tag}`, uploadedBy: "Uploader", uploadedByUserId: `u-${tag}`,
      retainUntil: new Date("2027-06-01T00:00:00Z"), ...(status ? { status } : {}),
    },
  });
}

describe("the guards-posting columns and values exist", () => {
  it("a batch takes each of the three new statuses, and a new batch has empty guards-posting columns", async () => {
    const t = await isolatedOrg();
    const fresh = await aBatch(t.org.id);
    expect(fresh).toMatchObject({ status: "CHECKING", shiftMapping: null, staffPostedBy: null, staffPostedByUserId: null, staffPostedAt: null, staffPostStartedAt: null, staffPostAttempts: 0, staffPostSummary: null, staffPostError: null });
    for (const status of ["STAFF_POSTING", "STAFF_POST_FAILED", "STAFF_POSTED"] as const) {
      expect((await aBatch(t.org.id, status)).status).toBe(status);
    }
  });

  it("a batch can hold a shift mapping and the guards-posting facts without touching the setup posting columns", async () => {
    const t = await isolatedOrg();
    const b = await aBatch(t.org.id);
    const done = await db.onboardingBatch.update({
      where: { id: b.id },
      data: { shiftMapping: { "LBP-HQ": "Day" }, staffPostedBy: "Poster", staffPostedByUserId: "u-poster", staffPostedAt: new Date("2026-12-19T09:00:00Z"), staffPostAttempts: 2, staffPostSummary: { employees: { file: 3, created: 3 } }, staffPostError: null },
    });
    expect(done.shiftMapping).toEqual({ "LBP-HQ": "Day" });
    expect(done).toMatchObject({ staffPostedBy: "Poster", staffPostAttempts: 2, postedBy: null, postedByUserId: null, postedAt: null, postAttempts: 0 });
  });

  it("the ledger takes an employee row and a deployment row", async () => {
    const t = await isolatedOrg();
    const b = await aBatch(t.org.id);
    for (const kind of ["EMPLOYEE", "DEPLOYMENT"] as const) {
      const row = await db.onboardingPostedItem.create({ data: { batchId: b.id, organizationId: t.org.id, kind, naturalKey: `EMP-${kind}`, entityId: null, outcome: "CREATED" } });
      expect(row.kind).toBe(kind);
    }
  });
});

describe("the per-company switch for posting the guards", () => {
  it("is OFF for a new company, and OFF for the demo company that already existed", async () => {
    const t = await isolatedOrg();
    expect((await db.organization.findUniqueOrThrow({ where: { id: t.org.id } })).onboardingStaffPostingEnabled).toBe(false);
    expect((await db.organization.findUniqueOrThrow({ where: { code: "DSS" } })).onboardingStaffPostingEnabled).toBe(false);
  });

  it("can be switched on for one company without changing another", async () => {
    const a = await isolatedOrg();
    const b = await isolatedOrg();
    await db.organization.update({ where: { id: a.org.id }, data: { onboardingStaffPostingEnabled: true } });
    expect((await db.organization.findUniqueOrThrow({ where: { id: a.org.id } })).onboardingStaffPostingEnabled).toBe(true);
    expect((await db.organization.findUniqueOrThrow({ where: { id: b.org.id } })).onboardingStaffPostingEnabled).toBe(false);
  });
});

describe("a bank change request can say which onboarding batch it came from", () => {
  async function aRequest(orgId: string, guardId: string, hr: ReturnType<Awaited<ReturnType<typeof isolatedOrg>>["ctx"]>, extra: { onboardingBatchId?: string } = {}) {
    const tag = uid();
    const emp = await createEmployee(hr, { firstName: "Link", lastName: `Test${tag}`, employmentDate: "2026-01-05", categoryId: guardId });
    return db.employeeChangeRequest.create({
      data: { organizationId: orgId, employeeId: emp.id, kind: "BANK", proposed: { bankName: "GTBank" }, previous: {}, reason: "Schema test", requestedBy: "Poster", requestedByUserId: `u-${tag}`, ...extra },
    });
  }

  it("has no link by default, which is how every existing request looks", async () => {
    const t = await isolatedOrg();
    const r = await aRequest(t.org.id, t.guardId, t.ctx("HR_ADMIN"));
    expect(r.onboardingBatchId).toBeNull();
  });

  it("takes the id of a real batch", async () => {
    const t = await isolatedOrg();
    const b = await aBatch(t.org.id);
    const r = await aRequest(t.org.id, t.guardId, t.ctx("HR_ADMIN"), { onboardingBatchId: b.id });
    expect(r.onboardingBatchId).toBe(b.id);
  });

  it("refuses an id that is not a batch", async () => {
    const t = await isolatedOrg();
    await expect(aRequest(t.org.id, t.guardId, t.ctx("HR_ADMIN"), { onboardingBatchId: "no-such-batch" })).rejects.toThrow();
  });
});
