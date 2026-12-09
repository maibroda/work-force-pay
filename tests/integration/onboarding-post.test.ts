import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { can, ForbiddenError } from "@/lib/auth/permissions";
import { buildTemplate } from "@/lib/bulk-onboarding/template";
import { checkOnboardingBatch, discardOnboardingBatch, getOnboardingBatch, setOnboardingEnabled, uploadOnboardingFile } from "@/server/services/onboarding-batch";
import { postOnboardingBatch } from "@/server/services/onboarding-post";
import { isolatedOrg } from "../helpers";

/**
 * Bulk onboarding, phase 3a: posting the setup sheets (clients, contracts, sites with their quota, salary structures as drafts). Invented data only (the fictional two-client sample:
 * clients LBP and HEL). Guards are checked but NOT posted in this phase, so no employee, pay rate or payroll figure may appear.
 */
const SAMPLE_PERSON_NAMES = ["Adeyemi", "Tunde"]; // the first guard of the sample: must never be in the batch record, the ledger or the audit entries

type Org = Awaited<ReturnType<typeof isolatedOrg>>;

async function setup(): Promise<{ t: Org; uploader: ReturnType<Org["ctx"]>; poster: ReturnType<Org["ctx"]>; batchId: string }> {
  const t = await isolatedOrg();
  const uploader = t.ctx("PAYROLL_ADMIN"); // may upload, but has no client right: cannot post
  const poster = t.ctx("COMPANY_ADMIN");
  await setOnboardingEnabled(poster, true);
  for (const g of ["Guard", "Supervisor", "Team Lead"]) await db.employeeCategory.create({ data: { organizationId: t.org.id, code: `OB-${g.toUpperCase().replace(/\W/g, "")}`, name: g } });
  const b = await uploadOnboardingFile(uploader, { fileName: "sample.xlsx", bytes: await buildTemplate({ sample: true }) });
  expect(b.status).toBe("READY");
  return { t, uploader, poster, batchId: b.id };
}

const counts = async (orgId: string) => ({
  clients: await db.client.count({ where: { organizationId: orgId } }),
  contracts: await db.contract.count({ where: { organizationId: orgId } }),
  beats: await db.beat.count({ where: { organizationId: orgId } }),
  quotas: await db.siteQuota.count({ where: { organizationId: orgId } }),
  structures: await db.salaryStructure.count({ where: { organizationId: orgId } }),
  employees: await db.employee.count({ where: { organizationId: orgId } }),
  payRates: await db.employeePayRate.count({ where: { organizationId: orgId } }),
  proposals: await db.payRateProposal.count({ where: { organizationId: orgId } }),
});

describe("bulk onboarding: posting the setup sheets", () => {
  let a: Awaited<ReturnType<typeof setup>>;
  let before: Awaited<ReturnType<typeof counts>>;

  beforeAll(async () => {
    a = await setup();
    before = await counts(a.t.org.id);
  }, 240_000);

  it("shows at check time what posting would make and what it would not, with no personal value", async () => {
    const b = await getOnboardingBatch(a.uploader, a.batchId);
    expect(b.plan?.counts).toEqual({
      clients: { file: 2, create: 2, exists: 0 },
      contracts: { file: 2, create: 2, exists: 0 },
      sites: { file: 3, create: 3, exists: 0 },
      quotas: { file: 6, create: 6, exists: 0 },
      structures: { file: 3, create: 3, exists: 0 },
    });
    const codes = b.plan!.notPosted.map((n) => n.code);
    expect(codes).toEqual(expect.arrayContaining(["GUARDS", "OPENING_BALANCES", "PERIOD_INPUTS", "STRUCTURE_AMOUNTS", "STRUCTURE_LATER_VERSION", "BILLING_RATE"]));
    const json = JSON.stringify(b.plan);
    for (const n of SAMPLE_PERSON_NAMES) expect(json).not.toContain(n);
  });

  it("is refused for anyone without the rights, for the uploader, and for another company; nothing is made", async () => {
    expect(can("PAYROLL_ADMIN", "onboarding.post")).toBe(true);
    for (const role of ["SUPER_ADMIN", "HR_ADMIN", "FINANCE", "AUDITOR", "OPERATIONS"] as const) expect(can(role, "onboarding.post"), role).toBe(false);
    await expect(postOnboardingBatch(a.t.ctx("AUDITOR"), a.batchId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(postOnboardingBatch(a.t.ctx("HR_ADMIN"), a.batchId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(postOnboardingBatch(a.uploader, a.batchId)).rejects.toBeInstanceOf(ForbiddenError); // payroll administrator: no client or structure right here
    // the company administrator who UPLOADED a file cannot post that file
    const own = await uploadOnboardingFile(a.poster, { fileName: "own.xlsx", bytes: await buildTemplate({ sample: true }) });
    await expect(postOnboardingBatch(a.poster, own.id)).rejects.toThrow(/different person/);
    await discardOnboardingBatch(a.poster, own.id);
    // another company cannot see this batch at all
    const other = await isolatedOrg();
    await setOnboardingEnabled(other.ctx("COMPANY_ADMIN"), true);
    await expect(postOnboardingBatch(other.ctx("COMPANY_ADMIN"), a.batchId)).rejects.toThrow(/not found/);
    expect(await counts(a.t.org.id)).toEqual(before);
  }, 120_000);

  it("posts the setup sheets: clients, contracts, sites, quota and DRAFT structures, and nothing about guards or pay", async () => {
    const b = await postOnboardingBatch(a.poster, a.batchId);
    expect(b.status).toBe("SETUP_POSTED");
    expect(b.postedBy).toBe(a.poster.name);
    const after = await counts(a.t.org.id);
    expect(after).toEqual({ ...before, clients: before.clients + 2, contracts: before.contracts + 2, beats: before.beats + 3, quotas: before.quotas + 6, structures: before.structures + 5 }); // 2 client structures + 3 role structures
    expect(after.employees).toBe(before.employees);
    expect(after.payRates).toBe(before.payRates);
    expect(after.proposals).toBe(before.proposals);

    const lbp = await db.client.findFirstOrThrow({ where: { organizationId: a.t.org.id, code: "LBP" } });
    const contract = await db.contract.findFirstOrThrow({ where: { organizationId: a.t.org.id, clientId: lbp.id } });
    expect(contract).toMatchObject({ contractNumber: "LBP-2026-001", status: "ACTIVE" });
    expect(Number(contract.operativeSharePct)).toBe(70);
    const sites = await db.beat.findMany({ where: { organizationId: a.t.org.id }, include: { siteQuotas: true }, orderBy: { code: "asc" } });
    expect(sites.map((s) => [s.code, s.approvedStrength, s.siteQuotas.reduce((n, q) => n + q.headcount, 0)])).toEqual([["HEL-ESTATE", 6, 6], ["LBP-HQ", 5, 5], ["LBP-IKJ", 2, 2]]);

    const structures = await db.salaryStructure.findMany({ where: { organizationId: a.t.org.id, clientId: { not: null } }, include: { components: true } });
    expect(structures.length).toBe(5);
    for (const s of structures) {
      expect(s.status).toBe("DRAFT"); // someone with the structure right activates them
      const pct = s.components.reduce((n, c) => n + Number(c.percentage ?? 0), 0);
      expect(pct).toBe(100);
    }
    expect(structures.filter((s) => s.parentId).length).toBe(3);
  }, 180_000);

  it("reconciles: every row of the file is made or already there, and the rest is listed with its reason", async () => {
    const b = await getOnboardingBatch(a.uploader, a.batchId);
    expect(b.postSummary?.balanced).toBe(true);
    expect(b.postSummary?.kinds.clients).toEqual({ file: 2, created: 2, exists: 0 });
    expect(b.postSummary?.kinds.quotas).toEqual({ file: 6, created: 6, exists: 0 });
    expect(b.postSummary?.notPosted.map((n) => n.code)).toContain("GUARDS");
    const ledger = await db.onboardingPostedItem.findMany({ where: { batchId: a.batchId } });
    expect(ledger.filter((l) => l.kind === "UNIT").length).toBe(2);
    expect(ledger.every((l) => l.outcome === "CREATED")).toBe(true);
  });

  it("keeps personal data out of the batch record, the ledger and the audit entries, and audits the posting", async () => {
    const batch = await db.onboardingBatch.findUniqueOrThrow({ where: { id: a.batchId } });
    const ledger = await db.onboardingPostedItem.findMany({ where: { batchId: a.batchId } });
    const audit = await db.auditLog.findMany({ where: { organizationId: a.t.org.id } });
    const text = JSON.stringify([batch, ledger, audit]);
    for (const n of SAMPLE_PERSON_NAMES) expect(text).not.toContain(n);
    const actions = audit.map((x) => x.action);
    expect(actions).toEqual(expect.arrayContaining(["ONBOARDING_POST_STARTED", "ONBOARDING_POSTED", "CLIENT_CREATE", "CONTRACT_CREATE", "BEAT_CREATE", "SITE_QUOTA_CREATE", "SALARY_STRUCTURE_CREATE"]));
    // the per-record entries hold ids and codes only: no client name, no component list
    const created = audit.filter((x) => x.action === "CLIENT_CREATE");
    for (const c of created) expect(JSON.stringify(c.newValue)).not.toMatch(/Lagoon|Harbour|contactPerson/);
  });

  it("cannot be posted twice, checked again or posted by the same person again", async () => {
    await expect(postOnboardingBatch(a.poster, a.batchId)).rejects.toThrow(/already been posted/);
    await expect(checkOnboardingBatch(a.poster, a.batchId)).rejects.toThrow(/posted/);
  });

  it("a second upload of the same file leaves everything already there exactly as it is", async () => {
    const snapshot = await db.client.findMany({ where: { organizationId: a.t.org.id }, orderBy: { code: "asc" } });
    const mid = await counts(a.t.org.id);
    const again = await uploadOnboardingFile(a.uploader, { fileName: "again.xlsx", bytes: await buildTemplate({ sample: true }) });
    expect(again.plan?.counts.clients).toEqual({ file: 2, create: 0, exists: 2 });
    expect(again.status).toBe("READY");
    const b = await postOnboardingBatch(a.poster, again.id);
    expect(b.postSummary?.kinds.clients).toEqual({ file: 2, created: 0, exists: 2 });
    expect(b.postSummary?.kinds.structures).toEqual({ file: 3, created: 0, exists: 3 });
    expect(await counts(a.t.org.id)).toEqual(mid);
    expect(await db.client.findMany({ where: { organizationId: a.t.org.id }, orderBy: { code: "asc" } })).toEqual(snapshot);
  }, 180_000);
});

describe("bulk onboarding: posting stops safely", () => {
  it("a structure code that is already taken stops it BEFORE anything is made, and it can be posted once the clash is removed", async () => {
    const s = await setup();
    const before = await counts(s.t.org.id);
    const clash = await db.salaryStructure.create({ data: { organizationId: s.t.org.id, code: "LBP-OBGUARD", name: "Some other structure", effectiveFrom: new Date("2026-01-01T00:00:00Z"), status: "DRAFT" } });
    await expect(postOnboardingBatch(s.poster, s.batchId)).rejects.toThrow(/LBP-OBGUARD/);
    expect(await counts(s.t.org.id)).toEqual({ ...before, structures: before.structures + 1 }); // only the clash itself
    const failed = await getOnboardingBatch(s.uploader, s.batchId);
    expect(failed.status).toBe("READY");
    expect(failed.postError).toMatch(/LBP-OBGUARD/);
    await db.salaryStructure.delete({ where: { id: clash.id } });
    const ok = await postOnboardingBatch(s.poster, s.batchId);
    expect(ok.status).toBe("SETUP_POSTED");
    expect(ok.postError).toBeNull();
  }, 240_000);

  it("a failure part-way keeps the clients already posted, says where it stopped, and posting again carries on without duplicates", async () => {
    const s = await setup();
    // A structure that belongs to ANOTHER client and takes the code HEL-STR: HEL's own transaction fails after LBP is complete.
    const other = await db.client.create({ data: { organizationId: s.t.org.id, code: "ZZZ", name: "Another client" } });
    const clash = await db.salaryStructure.create({ data: { organizationId: s.t.org.id, clientId: other.id, code: "HEL-STR", name: "Taken code", effectiveFrom: new Date("2026-01-01T00:00:00Z"), status: "DRAFT" } });
    await expect(postOnboardingBatch(s.poster, s.batchId)).rejects.toThrow(/HEL-STR/);
    const failed = await getOnboardingBatch(s.uploader, s.batchId);
    expect(failed.status).toBe("POST_FAILED");
    expect(failed.postError).toMatch(/HEL-STR/);
    expect(await db.client.count({ where: { organizationId: s.t.org.id, code: { in: ["LBP", "HEL"] } } })).toBe(1); // LBP stays, HEL was rolled back as a whole
    expect(await db.client.findFirst({ where: { organizationId: s.t.org.id, code: "HEL" } })).toBeNull();
    expect(await db.beat.count({ where: { organizationId: s.t.org.id, code: "HEL-ESTATE" } })).toBe(0);

    await db.salaryStructure.delete({ where: { id: clash.id } });
    const done = await postOnboardingBatch(s.poster, s.batchId);
    expect(done.status).toBe("SETUP_POSTED");
    expect(done.postAttempts).toBe(2);
    expect(done.postSummary?.balanced).toBe(true);
    expect(await db.client.count({ where: { organizationId: s.t.org.id, code: { in: ["LBP", "HEL"] } } })).toBe(2);
    expect(await db.contract.count({ where: { organizationId: s.t.org.id } })).toBe(2);
    expect(await db.beat.count({ where: { organizationId: s.t.org.id } })).toBe(3);
    expect(await db.siteQuota.count({ where: { organizationId: s.t.org.id } })).toBe(6);
    expect(done.postSummary?.kinds.clients).toEqual({ file: 2, created: 2, exists: 0 }); // LBP from the first attempt, HEL from the second
  }, 300_000);
});
