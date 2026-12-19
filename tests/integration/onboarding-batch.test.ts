import { beforeAll, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { db } from "@/lib/db";
import { can, ForbiddenError } from "@/lib/auth/permissions";
import { buildTemplate, buildWorkbook } from "@/lib/bulk-onboarding/template";
import { sheetDefs, TEMPLATE_VERSION } from "@/lib/bulk-onboarding/schema";
import {
  checkOnboardingBatch, discardOnboardingBatch, getOnboardingBatch, getOnboardingSetting, listOnboardingBatches, listOnboardingIssues, onboardingErrorReportCsv, onboardingRowsToFixXlsx,
  onboardingTemplateXlsx, setOnboardingEnabled, uploadOnboardingFile,
} from "@/server/services/onboarding-batch";
import { BusinessError } from "@/server/services/_base";
import { isolatedOrg } from "../helpers";

/**
 * Bulk onboarding, phase 2: an upload is stored encrypted, read, checked and kept as a result. Nothing is posted. Invented data only (the fictional two-client sample).
 * The sample needs the company to have the grades Guard, Supervisor and Team Lead; the first test shows what happens before they exist.
 */
const SAMPLE_PERSON_NAMES = ["Adeyemi", "Tunde"]; // the first guard of the sample: must never be found in the batch record, the issues or the audit entries

describe("bulk onboarding: store and check", () => {
  let t: Awaited<ReturnType<typeof isolatedOrg>>;
  let payroll: ReturnType<typeof t.ctx>;
  let admin: ReturnType<typeof t.ctx>;
  let other: Awaited<ReturnType<typeof isolatedOrg>>;
  let sample: Buffer;

  const counts = async (orgId: string) => ({
    clients: await db.client.count({ where: { organizationId: orgId } }),
    beats: await db.beat.count({ where: { organizationId: orgId } }),
    employees: await db.employee.count({ where: { organizationId: orgId } }),
    structures: await db.salaryStructure.count({ where: { organizationId: orgId } }),
    contracts: await db.contract.count({ where: { organizationId: orgId } }),
    payRates: await db.employeePayRate.count({ where: { organizationId: orgId } }),
  });
  const grade = (name: string) => db.employeeCategory.create({ data: { organizationId: t.org.id, code: `OB-${name.toUpperCase().replace(/\W/g, "").slice(0, 10)}`, name } });

  beforeAll(async () => {
    t = await isolatedOrg();
    other = await isolatedOrg();
    payroll = t.ctx("PAYROLL_ADMIN");
    admin = t.ctx("COMPANY_ADMIN");
    sample = await buildTemplate({ sample: true });
  }, 180_000);

  it("is off until an administrator switches it on, and the switch is audited", async () => {
    expect(await getOnboardingSetting(payroll)).toEqual({ enabled: false });
    await expect(uploadOnboardingFile(payroll, { fileName: "x.xlsx", bytes: sample })).rejects.toThrow(/switched off/);
    await expect(setOnboardingEnabled(payroll, true)).rejects.toBeInstanceOf(ForbiddenError); // a payroll administrator has no settings right
    await setOnboardingEnabled(admin, true);
    expect(await getOnboardingSetting(payroll)).toEqual({ enabled: true });
    const log = await db.auditLog.findFirst({ where: { organizationId: t.org.id, action: "ONBOARDING_SWITCHED" } });
    expect(log).not.toBeNull();
  });

  it("only the Payroll Administrator and the Company Administrator may upload (not the platform's super administrator, HR, finance or an auditor)", async () => {
    expect(can("PAYROLL_ADMIN", "onboarding.manage")).toBe(true);
    expect(can("COMPANY_ADMIN", "onboarding.manage")).toBe(true);
    for (const role of ["SUPER_ADMIN", "HR_ADMIN", "FINANCE", "AUDITOR", "OPERATIONS"] as const) expect(can(role, "onboarding.manage"), role).toBe(false);
    await expect(uploadOnboardingFile(t.ctx("AUDITOR"), { fileName: "x.xlsx", bytes: sample })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listOnboardingBatches(t.ctx("HR_ADMIN"))).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("refuses what is not an Excel workbook, an empty file and a file that is too big, with a plain message, and stores nothing", async () => {
    const before = await db.onboardingBatch.count({ where: { organizationId: t.org.id } });
    await expect(uploadOnboardingFile(payroll, { fileName: "people.csv", bytes: Buffer.from("a,b") })).rejects.toThrow(/\.xlsx/);
    await expect(uploadOnboardingFile(payroll, { fileName: "x.xlsx", bytes: Buffer.alloc(0) })).rejects.toThrow(/empty/);
    await expect(uploadOnboardingFile(payroll, { fileName: "x.xlsx", bytes: Buffer.alloc(11 * 1024 * 1024) })).rejects.toBeInstanceOf(BusinessError);
    expect(await db.onboardingBatch.count({ where: { organizationId: t.org.id } })).toBe(before);
  });

  it("a file that is not the onboarding template is stored as unusable with the reason, not as an exception", async () => {
    const plain = new ExcelJS.Workbook();
    plain.addWorksheet("Staff").addRow(["Name"]);
    const b = await uploadOnboardingFile(payroll, { fileName: "other.xlsx", bytes: Buffer.from(await plain.xlsx.writeBuffer()) });
    expect(b.status).toBe("UNREADABLE");
    const issues = await listOnboardingIssues(payroll, b.id);
    expect(issues.issues[0]).toMatchObject({ sheet: "FILE", code: "FILE_UNUSABLE", severity: "ERROR" });
    expect(issues.issues[0].message).toMatch(/not a WorkforcePay onboarding workbook/);
  }, 60_000);

  it("checks the sample against a company that has no grades yet: errors that say which grade, nothing created", async () => {
    const before = await counts(t.org.id);
    const b = await uploadOnboardingFile(payroll, { fileName: "sample.xlsx", bytes: sample });
    expect(b.status).toBe("HAS_ERRORS");
    expect(b.errorCount).toBeGreaterThan(0);
    const first = await listOnboardingIssues(payroll, b.id, { severity: "ERROR" });
    expect(first.issues.some((i) => /no job categories|not one of the company's job categories/.test(i.message))).toBe(true);
    expect(await counts(t.org.id)).toEqual(before);
  }, 120_000);

  describe("once the company has the grades", () => {
    let batchId: string;
    beforeAll(async () => {
      for (const g of ["Guard", "Supervisor", "Team Lead"]) await grade(g);
    });

    it("the same file is clean (one warning: a site over quota), shows what it would create, and creates nothing", async () => {
      const before = await counts(t.org.id);
      const b = await uploadOnboardingFile(payroll, { fileName: "sample.xlsx", bytes: sample });
      batchId = b.id;
      expect(b.status).toBe("READY");
      expect(b.errorCount).toBe(0);
      // the company holds no contract rates yet, so each of the 13 guards without a personal gross also gets the "no contract rate" warning (a warning, not an error: the setup sheets can still be posted)
      const noRate = (await listOnboardingIssues(payroll, b.id, { severity: "WARNING" })).issues.filter((i) => i.code === "NO_CONTRACT_RATE").length;
      expect(noRate).toBe(13);
      expect(b.warningCount - noRate).toBe(1);
      expect(b.overQuotaSites).toBe(1);
      expect(b.summary?.sheets?.GUARDS).toMatchObject({ rows: 14, create: 14, update: 0 });
      expect(b.summary?.sheets?.CLIENTS).toMatchObject({ rows: 2, create: 2 });
      expect(b.templateVersion).toBe(TEMPLATE_VERSION);
      expect(await counts(t.org.id)).toEqual(before); // nothing posted: no client, site, structure, contract, employee or pay rate
    }, 120_000);

    it("keeps the file encrypted, and no name, NIN or account number is in the batch, the issues or the audit entries", async () => {
      const file = await db.onboardingBatchFile.findUniqueOrThrow({ where: { batchId } });
      expect(Buffer.from(file.data).subarray(0, 2).toString()).not.toBe("PK"); // not a readable zip
      expect(Buffer.from(file.data).toString("latin1")).not.toContain("EMP-0001");
      const batch = await db.onboardingBatch.findUniqueOrThrow({ where: { id: batchId } });
      const issues = await db.onboardingIssue.findMany({ where: { batchId } });
      const audit = await db.auditLog.findMany({ where: { organizationId: t.org.id, entity: "OnboardingBatch" } });
      const text = JSON.stringify([batch, issues, audit]);
      for (const secret of [...SAMPLE_PERSON_NAMES, "0100000001", "00000000001", "08030000001"]) expect(text, secret).not.toContain(secret);
      expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["ONBOARDING_BATCH_UPLOADED", "ONBOARDING_BATCH_CHECKED"]));
      expect(batch.retainUntil.getTime() - batch.uploadedAt.getTime()).toBeGreaterThan(89 * 86_400_000);
    });

    it("records who uploaded it, and lists it newest first", async () => {
      const b = await getOnboardingBatch(payroll, batchId);
      expect(b.uploadedBy).toBe(payroll.name);
      const list = await listOnboardingBatches(payroll);
      expect(list[0].uploadedAt.getTime()).toBeGreaterThanOrEqual(list[list.length - 1].uploadedAt.getTime());
      expect(list.some((x) => x.id === batchId)).toBe(true);
    });

    it("a client or guard the company already has is shown as an update, and a contract that belongs to someone else is an error", async () => {
      const c = await db.client.create({ data: { organizationId: t.org.id, code: "LBP", name: "Lagoon Bank Plc" } });
      await db.contract.create({ data: { organizationId: t.org.id, clientId: c.id, contractNumber: "LBP-2026-001", name: "x", startDate: new Date("2026-01-01T00:00:00Z") } });
      const re = await checkOnboardingBatch(payroll, batchId);
      expect(re.summary?.sheets?.CLIENTS).toMatchObject({ create: 1, update: 1 });
      expect(re.status).toBe("READY"); // the contract belongs to the same client: fine
      expect(re.checkCount).toBe(2);
      const hel = await db.client.create({ data: { organizationId: t.org.id, code: "OTHERCO", name: "Other Co" } });
      await db.contract.updateMany({ where: { organizationId: t.org.id, contractNumber: "LBP-2026-001" }, data: { clientId: hel.id } });
      const bad = await checkOnboardingBatch(payroll, batchId);
      expect(bad.status).toBe("HAS_ERRORS");
      expect((await listOnboardingIssues(payroll, batchId, { severity: "ERROR" })).issues.map((i) => i.code)).toContain("CONTRACT_OWNED");
      // a check replaces the list as a whole: it does not pile up
      const again = await checkOnboardingBatch(payroll, batchId);
      expect(again.errorCount).toBe(bad.errorCount);
      expect(await db.onboardingIssue.count({ where: { batchId, severity: "ERROR" } })).toBe(bad.errorCount);
    }, 180_000);

    it("the problems come back as a CSV with no personal value, and the rows to fix as a workbook that masks a NIN, an account number and an RSA PIN", async () => {
      const csv = await onboardingErrorReportCsv(payroll, batchId);
      expect(csv.split("\r\n")[0]).toBe("Sheet,Row,Column,Severity,What is wrong");
      expect(csv).toContain("CLIENTS");
      for (const secret of [...SAMPLE_PERSON_NAMES, "0100000001", "00000000001"]) expect(csv, secret).not.toContain(secret);

      // make a guard row wrong so the extract has a guard in it
      const wb = await buildWorkbook({ sample: true });
      const ws = wb.getWorksheet("GUARDS")!;
      const col = (k: string) => sheetDefs().find((d) => d.key === "GUARDS")!.fields.findIndex((f) => f.key === k) + 1;
      ws.getCell(2, col("gender")).value = "Robot";
      const bad = await uploadOnboardingFile(payroll, { fileName: "bad.xlsx", bytes: Buffer.from(await wb.xlsx.writeBuffer()) });
      const xlsx = await onboardingRowsToFixXlsx(payroll, bad.id);
      const out = new ExcelJS.Workbook();
      await out.xlsx.load(xlsx as unknown as ExcelJS.Buffer);
      const guards = out.getWorksheet("GUARDS")!;
      const text = JSON.stringify(guards.getSheetValues());
      expect(text).toContain("Robot");
      expect(text).not.toContain("00000000001"); // the NIN
      expect(text).not.toContain("0100000001"); // the account number
      expect(text).toContain("0001"); // its last four digits
      expect(await db.auditLog.count({ where: { organizationId: t.org.id, action: "ONBOARDING_ROWS_EXPORTED" } })).toBeGreaterThan(0);
    }, 240_000);

    it("a stored file that has been altered, or moved to another upload, is refused when it is opened", async () => {
      const b = await uploadOnboardingFile(payroll, { fileName: "again.xlsx", bytes: sample });
      const file = await db.onboardingBatchFile.findUniqueOrThrow({ where: { batchId: b.id } });
      const flipped = Buffer.from(file.data);
      flipped[10] ^= 1;
      await db.onboardingBatchFile.update({ where: { batchId: b.id }, data: { data: flipped } });
      await expect(checkOnboardingBatch(payroll, b.id)).rejects.toThrow(/could not be opened/);
      // the right bytes under a different batch id do not open either (the id is bound into the encryption)
      const c = await uploadOnboardingFile(payroll, { fileName: "third.xlsx", bytes: sample });
      const cf = await db.onboardingBatchFile.findUniqueOrThrow({ where: { batchId: c.id } });
      await db.onboardingBatchFile.update({ where: { batchId: b.id }, data: { data: cf.data, iv: cf.iv, tag: cf.tag } });
      await expect(checkOnboardingBatch(payroll, b.id)).rejects.toThrow(/could not be opened/);
    }, 240_000);

    it("discarding deletes the stored file, keeps the record and its problems, and an upload cannot be checked after that", async () => {
      const b = await uploadOnboardingFile(payroll, { fileName: "toss.xlsx", bytes: sample });
      const issuesBefore = await db.onboardingIssue.count({ where: { batchId: b.id } });
      const d = await discardOnboardingBatch(payroll, b.id);
      expect(d.status).toBe("DISCARDED");
      expect(await db.onboardingBatchFile.count({ where: { batchId: b.id } })).toBe(0);
      expect(await db.onboardingIssue.count({ where: { batchId: b.id } })).toBe(issuesBefore);
      await expect(checkOnboardingBatch(payroll, b.id)).rejects.toThrow(/discarded/);
      await expect(onboardingRowsToFixXlsx(payroll, b.id)).rejects.toThrow(/no longer available/);
      expect(await db.auditLog.count({ where: { organizationId: t.org.id, action: "ONBOARDING_BATCH_DISCARDED", entityId: b.id } })).toBe(1);
    }, 180_000);

    it("the template offers the company's own grades", async () => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load((await onboardingTemplateXlsx(payroll)) as unknown as ExcelJS.Buffer);
      const lists = JSON.stringify(wb.getWorksheet("LISTS")!.getSheetValues());
      for (const g of ["Guard", "Supervisor", "Team Lead"]) expect(lists).toContain(g);
      expect(lists).not.toContain("Senior Guard"); // the template's own default list is replaced
    }, 120_000);
  });

  describe("tenant isolation", () => {
    it("another company can neither read, check, discard, list nor download an upload", async () => {
      const mine = (await listOnboardingBatches(payroll))[0];
      await db.organization.update({ where: { id: other.org.id }, data: { bulkOnboardingEnabled: true } });
      const stranger = other.ctx("PAYROLL_ADMIN");
      expect(await listOnboardingBatches(stranger)).toEqual([]);
      await expect(getOnboardingBatch(stranger, mine.id)).rejects.toThrow(/not found/);
      await expect(checkOnboardingBatch(stranger, mine.id)).rejects.toThrow(/not found/);
      await expect(discardOnboardingBatch(stranger, mine.id)).rejects.toThrow(/not found/);
      await expect(listOnboardingIssues(stranger, mine.id)).rejects.toThrow(/not found/);
      await expect(onboardingErrorReportCsv(stranger, mine.id)).rejects.toThrow(/not found/);
      await expect(onboardingRowsToFixXlsx(stranger, mine.id)).rejects.toThrow(/not found/);
      expect((await getOnboardingBatch(payroll, mine.id)).id).toBe(mine.id);
    });

    it("what is already in another company never counts as 'already in the company'", async () => {
      await db.client.create({ data: { organizationId: other.org.id, code: "HEL", name: "Harbour Estates Ltd" } });
      const mine = (await listOnboardingBatches(payroll)).find((b) => b.status !== "DISCARDED" && b.status !== "UNREADABLE")!;
      const re = await checkOnboardingBatch(payroll, mine.id);
      expect(re.summary?.sheets?.CLIENTS?.update ?? 0).toBeLessThanOrEqual(1); // HEL exists only in the other company, so it is still a create here
      expect(re.summary?.sheets?.CLIENTS?.create).toBeGreaterThanOrEqual(1);
    }, 120_000);
  });
});
