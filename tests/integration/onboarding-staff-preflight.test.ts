import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { ForbiddenError } from "@/lib/auth/permissions";
import { buildTemplate } from "@/lib/bulk-onboarding/template";
import { discardOnboardingBatch, setOnboardingEnabled, uploadOnboardingFile } from "@/server/services/onboarding-batch";
import { postOnboardingBatch } from "@/server/services/onboarding-post";
import { preflightStaffPosting } from "@/server/services/onboarding-staff-preflight";
import { createEmployee } from "@/server/services/employees";
import { protectEmployeeNin } from "@/server/services/employee-sensitive";
import { isolatedOrg } from "../helpers";

/**
 * Bulk onboarding 3b-4a: the pre-flight before the guards are posted, against a real database (docs/plans/bulk-onboarding-3b4-guards-posting.md, sections 2 and 3). The decisions themselves are
 * proved in tests/unit/bulk-onboarding-staff-preflight.test.ts; here: who may ask, which batch states are allowed, that the company's own records are read (numbering rule, staff numbers, the batch's
 * ledger, national ID numbers by hash, contract rates), that another company's records are never seen, that it writes NOTHING, and that no personal value is in what comes back.
 * Invented data only (the fictional two-client sample). In the sample, GUARDS rows 2-15 are staff numbers EMP-0001 to EMP-0014; row 6 has a personal gross; row 3's national ID number is 00000000002.
 */
const SAMPLE_PERSON_NAMES = ["Adeyemi", "Tunde"];
const ROW3_NIN = "00000000002";
const ROW3_ACCOUNT = "0100000002";

type Org = Awaited<ReturnType<typeof isolatedOrg>>;

async function setup() {
  const t = await isolatedOrg();
  const uploader = t.ctx("PAYROLL_ADMIN");
  const poster = t.ctx("COMPANY_ADMIN");
  await setOnboardingEnabled(poster, true);
  for (const g of ["Guard", "Supervisor", "Team Lead"]) await db.employeeCategory.create({ data: { organizationId: t.org.id, code: `OB-${g.toUpperCase().replace(/\W/g, "")}`, name: g } });
  // the company numbers staff like the sample: EMP-0001
  await db.numberingRule.upsert({ where: { organizationId_entity: { organizationId: t.org.id, entity: "EMPLOYEE" } }, update: { prefix: "EMP", separator: "-", digits: 4, nextNumber: 1 }, create: { organizationId: t.org.id, entity: "EMPLOYEE", prefix: "EMP", separator: "-", digits: 4, nextNumber: 1 } });
  const b = await uploadOnboardingFile(uploader, { fileName: "sample.xlsx", bytes: await buildTemplate({ sample: true }) });
  expect(b.status).toBe("READY");
  return { t, uploader, poster, batchId: b.id };
}

/** The contract rates the pay run would use: one for each client and grade the sample's guards are on. Entered by hand, as they are in the product. */
async function addRates(t: Org) {
  const structure = await db.salaryStructure.findFirstOrThrow({ where: { organizationId: t.org.id } });
  for (const [client, grade] of [["LBP", "Guard"], ["HEL", "Guard"], ["HEL", "Team Lead"]] as const) {
    const contract = await db.contract.findFirstOrThrow({ where: { organizationId: t.org.id, client: { code: client } } });
    const category = await db.employeeCategory.findFirstOrThrow({ where: { organizationId: t.org.id, name: grade } });
    await db.contractRate.create({ data: { organizationId: t.org.id, contractId: contract.id, categoryId: category.id, salaryStructureId: structure.id, agreedRate: 100000, effectiveFrom: new Date("2026-01-01T00:00:00Z") } });
  }
}

const writes = async (orgId: string) => ({
  employees: await db.employee.count({ where: { organizationId: orgId } }),
  ledger: await db.onboardingPostedItem.count({ where: { organizationId: orgId } }),
  audit: await db.auditLog.count({ where: { organizationId: orgId } }),
  requests: await db.employeeChangeRequest.count({ where: { organizationId: orgId } }),
  deployments: await db.deployment.count({ where: { organizationId: orgId } }),
  rule: await db.numberingRule.findUniqueOrThrow({ where: { organizationId_entity: { organizationId: orgId, entity: "EMPLOYEE" } } }).then((r) => r.nextNumber),
});

describe("bulk onboarding: the pre-flight before posting the guards", () => {
  let a: Awaited<ReturnType<typeof setup>>;
  const rowsOf = (v: Awaited<ReturnType<typeof preflightStaffPosting>>, code: string) => v.refusals.filter((r) => r.code === code).map((r) => r.row);

  beforeAll(async () => {
    a = await setup();
  }, 240_000);

  it("is refused until the setup sheets are posted, and for anyone without the right, the uploader and another company", async () => {
    await expect(preflightStaffPosting(a.poster, a.batchId)).rejects.toThrow(/Post the setup sheets/);
    const posted = await postOnboardingBatch(a.poster, a.batchId);
    expect(posted.status).toBe("SETUP_POSTED");
    await expect(preflightStaffPosting(a.t.ctx("AUDITOR"), a.batchId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(preflightStaffPosting(a.t.ctx("HR_ADMIN"), a.batchId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(preflightStaffPosting(a.uploader, a.batchId)).rejects.toThrow(/different person/);
    const other = await isolatedOrg();
    await setOnboardingEnabled(other.ctx("COMPANY_ADMIN"), true);
    await expect(preflightStaffPosting(other.ctx("COMPANY_ADMIN"), a.batchId)).rejects.toThrow(/not found/);
  }, 240_000);

  it("refuses every guard with no contract rate and no personal gross, and says nothing else about a clean file", async () => {
    const v = await preflightStaffPosting(a.poster, a.batchId);
    expect(v.ok).toBe(false);
    expect(v.guards).toBe(14);
    expect(v.alreadyMade).toBe(0);
    expect(rowsOf(v, "NO_CONTRACT_RATE")).toEqual([2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15]); // row 6 has a personal gross
    expect(v.refusals.filter((r) => r.code !== "NO_CONTRACT_RATE")).toEqual([]);
  });

  it("passes once the contract rates are in, and writes nothing at all", async () => {
    await addRates(a.t);
    const before = await writes(a.t.org.id);
    const v = await preflightStaffPosting(a.poster, a.batchId);
    expect(v.refusals).toEqual([]);
    expect(v.ok).toBe(true);
    expect(await writes(a.t.org.id)).toEqual(before); // no person, no ledger row, no audit entry, no request, no deployment, the staff-number counter not moved
  });

  it("returns counts, rows and codes only: no name, national ID number or account number", async () => {
    const v = await preflightStaffPosting(a.poster, a.batchId);
    const json = JSON.stringify(v);
    for (const n of SAMPLE_PERSON_NAMES) expect(json).not.toContain(n);
    expect(json).not.toContain(ROW3_NIN);
    expect(json).not.toContain(ROW3_ACCOUNT);
  });

  it("never sees another company's people: the same staff number and national ID number there are no clash here", async () => {
    const other = await isolatedOrg();
    const hr = other.ctx("HR_ADMIN", null, 1);
    const e = await createEmployee(hr, { firstName: "Other", lastName: "Company", employmentDate: "2025-01-01", categoryId: other.guardId });
    await db.employee.update({ where: { id: e.id }, data: { employeeNumber: "EMP-0001", accountNumber: ROW3_ACCOUNT, ...(await protectEmployeeNin(other.org.id, e.id, ROW3_NIN)) } });
    const v = await preflightStaffPosting(a.poster, a.batchId);
    expect(v.refusals).toEqual([]);
  }, 120_000);

  it("refuses a national ID number already held by someone in the company, naming only that person's staff number", async () => {
    const hr = a.t.ctx("HR_ADMIN", null, 1);
    const e = await createEmployee(hr, { firstName: "Existing", lastName: "Holder", employmentDate: "2025-01-01", categoryId: a.t.guardId });
    await db.employee.update({ where: { id: e.id }, data: { employeeNumber: "EMP-9001", ...(await protectEmployeeNin(a.t.org.id, e.id, ROW3_NIN)) } });
    const v = await preflightStaffPosting(a.poster, a.batchId);
    expect(rowsOf(v, "NIN_HELD")).toEqual([3]);
    expect(v.refusals.find((r) => r.code === "NIN_HELD")!.message).toContain("EMP-9001");
    expect(JSON.stringify(v)).not.toContain(ROW3_NIN);
    expect(v.refusals.filter((r) => r.code !== "NIN_HELD")).toEqual([]);
  }, 120_000);

  it("refuses a bank account already held by someone in the company, without repeating the number", async () => {
    const hr = a.t.ctx("HR_ADMIN", null, 3);
    const e = await createEmployee(hr, { firstName: "Account", lastName: "Holder", employmentDate: "2025-01-01", categoryId: a.t.guardId });
    await db.employee.update({ where: { id: e.id }, data: { employeeNumber: "EMP-9002", accountNumber: ROW3_ACCOUNT } });
    const v = await preflightStaffPosting(a.poster, a.batchId);
    expect(rowsOf(v, "ACCOUNT_HELD")).toEqual([3]);
    expect(JSON.stringify(v)).not.toContain(ROW3_ACCOUNT);
    expect(v.ok).toBe(false);
  }, 120_000);

  it("refuses a staff number that already belongs to someone in the company, and skips a guard this batch already made", async () => {
    const hr = a.t.ctx("HR_ADMIN", null, 2);
    // earlier tests in this file used the counter: put it back to the start so the company's next number is the one the sample's first guard has
    await db.numberingRule.update({ where: { organizationId_entity: { organizationId: a.t.org.id, entity: "EMPLOYEE" } }, data: { nextNumber: 1 } });
    const e = await createEmployee(hr, { firstName: "Earlier", lastName: "Person", employmentDate: "2025-01-01", categoryId: a.t.guardId });
    expect(e.employeeNumber).toBe("EMP-0001"); // the company's own counter hands out the number the sample's first guard has
    const taken = await preflightStaffPosting(a.poster, a.batchId);
    expect(rowsOf(taken, "STAFF_NUMBER_TAKEN")).toEqual([2]);
    expect(taken.ok).toBe(false);
    // the same person, now recorded in this batch's own ledger as made by it: skipped, and a re-post would resume
    await db.onboardingPostedItem.create({ data: { batchId: a.batchId, organizationId: a.t.org.id, kind: "EMPLOYEE", naturalKey: "EMP-0001", entityId: e.id, outcome: "CREATED" } });
    const resumed = await preflightStaffPosting(a.poster, a.batchId);
    expect(rowsOf(resumed, "STAFF_NUMBER_TAKEN")).toEqual([]);
    expect(resumed.alreadyMade).toBe(1);
  }, 120_000);

  it("is not offered for a discarded or already finished batch", async () => {
    const own = await uploadOnboardingFile(a.uploader, { fileName: "again.xlsx", bytes: await buildTemplate({ sample: true }) });
    await discardOnboardingBatch(a.uploader, own.id);
    await expect(preflightStaffPosting(a.poster, own.id)).rejects.toThrow(/Post the setup sheets/);
    await db.onboardingBatch.update({ where: { id: a.batchId }, data: { status: "STAFF_POSTED" } });
    await expect(preflightStaffPosting(a.poster, a.batchId)).rejects.toThrow(/already been posted/);
    await db.onboardingBatch.update({ where: { id: a.batchId }, data: { status: "STAFF_POSTING" } });
    await expect(preflightStaffPosting(a.poster, a.batchId)).rejects.toThrow(/being posted/);
    await db.onboardingBatch.update({ where: { id: a.batchId }, data: { status: "SETUP_POSTED" } });
  }, 120_000);
});
