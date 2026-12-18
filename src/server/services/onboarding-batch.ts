import { randomUUID, createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { Prisma } from "@prisma/client";
import type { Ctx } from "@/lib/auth/context";
import { newestStartFirst } from "@/lib/dates";
import { decryptBytes, DocumentKeyError, documentKey, encryptBytes } from "@/lib/document-crypto";
import { csvField } from "@/lib/employee-import";
import { DEFAULT_CALENDAR_RULE } from "@/lib/payroll-calendar";
import { watDate } from "@/lib/payroll/hourly";
import { BULK_MAX_BYTES, readOnboardingWorkbook, type ParsedWorkbook } from "@/lib/bulk-onboarding/reader";
import { sheetDefs, SHEET_ORDER, type SheetKey } from "@/lib/bulk-onboarding/schema";
import { buildTemplate } from "@/lib/bulk-onboarding/template";
import { planPosting, type NotPosted, type PostPlan } from "@/lib/bulk-onboarding/post-plan";
import { personKey, validateOnboarding, type Issue, type ReferenceData, type ValidationResult, type WageFloorSummary } from "@/lib/bulk-onboarding/validate";
import { assertCan, BusinessError, db, toJson, type Tx } from "./_base";
import { logAudit } from "./audit";
import { loadWageFloorReference } from "./onboarding-wage-floor";

/**
 * Bulk onboarding, phase 2 (docs/plans/bulk-onboarding.md): STORE a filled workbook encrypted, READ it as a stream, CHECK every row against the workbook's rules and the company's
 * existing records, and keep the result for the preview. NOTHING IS POSTED: no client, site, structure, employee, pay rate or payroll figure is created or changed by anything here.
 * Posting is a later phase and needs a different person from the uploader. Behind a per-company switch that is OFF until an administrator turns it on.
 *
 * Personal data: the batch row holds counts and who/when only. The workbook is kept encrypted (AES-256-GCM, the document key, the batch id bound in) and is the only copy of the
 * names, NINs and account numbers; the issue messages never repeat a personal value; audit entries carry ids and counts. Every query is scoped to the caller's company.
 */
export const RETAIN_DAYS = 90;
const ISSUE_CHUNK = 2000;
export const ISSUES_PAGE = 200;
const aad = (batchId: string) => `onboarding-batch:${batchId}`;

const DATA_SHEETS = sheetDefs().map((d) => d.key);
const sheetRank = new Map<string, number>([["FILE", -1], ...SHEET_ORDER.map((s, i) => [s, i] as [string, number])]);

// ───────────────────────────── the switch ─────────────────────────────

async function switchedOn(ctx: Ctx, tx: Tx = db) {
  const org = await tx.organization.findUnique({ where: { id: ctx.orgId }, select: { bulkOnboardingEnabled: true } });
  return Boolean(org?.bulkOnboardingEnabled);
}

export async function getOnboardingSetting(ctx: Ctx) {
  assertCan(ctx, "onboarding.manage");
  return { enabled: await switchedOn(ctx) };
}

/** Switches bulk onboarding on or off for the company (administrators with the settings right). Batches already uploaded stay as they are either way. */
export async function setOnboardingEnabled(ctx: Ctx, enabled: boolean) {
  assertCan(ctx, "settings.manage");
  return db.$transaction(async (tx) => {
    await tx.organization.update({ where: { id: ctx.orgId }, data: { bulkOnboardingEnabled: enabled } });
    await logAudit(ctx, { action: "ONBOARDING_SWITCHED", entity: "Organization", entityId: ctx.orgId, newValue: { enabled, fields: ["bulkOnboardingEnabled"] } }, tx);
    return { enabled };
  });
}

export async function requireOn(ctx: Ctx) {
  if (!(await switchedOn(ctx))) throw new BusinessError("Bulk onboarding is switched off for your company. An administrator can switch it on under Settings.");
}

// ───────────────────────────── what the company already has ─────────────────────────────

/** A snapshot of the company's records the checker compares the file with. Read only, scoped to the company. */
export async function loadReference(orgId: string, tx: Tx = db): Promise<ReferenceData> {
  const today = watDate(new Date());
  const [clients, contracts, beats, employees, categories, pfas, structures, calendar, rule] = await Promise.all([
    tx.client.findMany({ where: { organizationId: orgId }, select: { code: true } }),
    tx.contract.findMany({ where: { organizationId: orgId }, select: { contractNumber: true, client: { select: { code: true } } } }),
    tx.beat.findMany({ where: { organizationId: orgId }, select: { code: true, client: { select: { code: true } } } }),
    tx.employee.findMany({ where: { organizationId: orgId }, select: { employeeNumber: true, accountNumber: true, firstName: true, lastName: true, dateOfBirth: true } }),
    tx.employeeCategory.findMany({ where: { organizationId: orgId }, select: { name: true } }),
    tx.pensionFundAdministrator.findMany({ where: { organizationId: orgId, active: true }, select: { name: true } }),
    tx.salaryStructure.findMany({ where: { organizationId: orgId, clientId: { not: null }, categoryId: { not: null } }, select: { client: { select: { code: true } }, category: { select: { name: true } } } }),
    tx.payrollCalendarSetting.findUnique({ where: { organizationId: orgId }, select: { payDayOfMonth: true } }),
    tx.payrollRule.findFirst({ where: { organizationId: orgId, effectiveFrom: { lte: new Date(`${today}T00:00:00Z`) }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date(`${today}T00:00:00Z`) } }] }, orderBy: newestStartFirst(), select: { prorationBasis: true } }),
  ]);
  const accounts = new Map<string, string>();
  for (const e of employees) if (e.accountNumber) accounts.set(e.accountNumber, e.employeeNumber);
  // name and date of birth of the people the company has, for the "possible duplicate person" warning: held in memory for the check only, never written to a report (the warning names the staff number)
  const people = new Map<string, string>();
  for (const e of employees) if (e.dateOfBirth) people.set(personKey(e.firstName, e.lastName, e.dateOfBirth.toISOString().slice(0, 10)), e.employeeNumber);
  const structureKeys = new Set<string>();
  for (const s of structures) if (s.client && s.category) structureKeys.add(`${s.client.code}|${s.category.name.toLowerCase()}`);
  return {
    today,
    company: { payDay: calendar?.payDayOfMonth ?? DEFAULT_CALENDAR_RULE.payDayOfMonth, prorationBasis: rule?.prorationBasis === "FIXED_30" ? "30 days" : "Calendar days" },
    grades: categories.map((c) => c.name),
    pfas: pfas.map((p) => p.name),
    existing: {
      clients: new Set(clients.map((c) => c.code)),
      contracts: new Map(contracts.map((c) => [c.contractNumber, c.client.code])),
      sites: new Map(beats.map((b) => [b.code, b.client.code])),
      employees: new Set(employees.map((e) => e.employeeNumber)),
      structures: structureKeys,
      accounts,
      people,
    },
    // which client and grade have a contract rate and from when (no amounts): for the "no contract rate" error
    contractRates: (await tx.contractRate.findMany({ where: { organizationId: orgId }, select: { effectiveFrom: true, effectiveTo: true, category: { select: { name: true } }, contract: { select: { client: { select: { code: true } } } } } })).map((r) => ({
      clientCode: r.contract.client.code,
      gradeName: r.category.name,
      effectiveFrom: r.effectiveFrom.toISOString().slice(0, 10),
      effectiveTo: r.effectiveTo ? r.effectiveTo.toISOString().slice(0, 10) : null,
    })),
    // the company's minimum wage rule and contract rates, for the wage-floor warning (a warning only; docs/plans/minimum-wage-onboarding-warning.md)
    wageFloor: await loadWageFloorReference(orgId, tx),
  };
}

/** The blank template, with the company's own job categories on the Grade drop-down. Reads the company's categories only; writes nothing. */
export async function onboardingTemplateXlsx(ctx: Ctx): Promise<Buffer> {
  assertCan(ctx, "onboarding.manage");
  await requireOn(ctx);
  const categories = await db.employeeCategory.findMany({ where: { organizationId: ctx.orgId }, select: { name: true }, orderBy: { name: "asc" } });
  return buildTemplate({ grades: categories.map((c) => c.name) });
}

// ───────────────────────────── upload and check ─────────────────────────────

export type BatchRow = Prisma.OnboardingBatchGetPayload<object>;

/** What posting would make and what it would not, as kept on the batch: counts and reasons only. No name, address or contact of anyone. */
export type PlanSummary = { counts: PostPlan["counts"]; notPosted: NotPosted[] };
export type PostSummary = { kinds: Record<string, { file: number; created: number; exists: number }>; notPosted: NotPosted[]; balanced: boolean; finishedAt: string };

export const planSummary = (p: PostPlan): PlanSummary => ({ counts: p.counts, notPosted: p.notPosted });

export const shape = (b: BatchRow) => ({
  id: b.id,
  fileName: b.fileName,
  fileSize: b.fileSize,
  status: b.status,
  templateVersion: b.templateVersion,
  summary: (b.summary ?? null) as { sheets?: Record<string, { rows: number; errors: number; warnings: number; create: number; update: number }>; overQuota?: { sites: number; guards: number }; wageFloor?: WageFloorSummary | null } | null,
  errorCount: b.errorCount,
  warningCount: b.warningCount,
  issuesTruncated: b.issuesTruncated,
  overQuotaSites: b.overQuotaSites,
  overQuotaGuards: b.overQuotaGuards,
  checkCount: b.checkCount,
  uploadedBy: b.uploadedBy,
  uploadedByUserId: b.uploadedByUserId,
  uploadedAt: b.uploadedAt,
  checkedAt: b.checkedAt,
  retainUntil: b.retainUntil,
  discardedAt: b.discardedAt,
  plan: (b.plan ?? null) as PlanSummary | null,
  postedBy: b.postedBy,
  postedAt: b.postedAt,
  postAttempts: b.postAttempts,
  postSummary: (b.postSummary ?? null) as PostSummary | null,
  postError: b.postError,
});
export type OnboardingBatchView = ReturnType<typeof shape>;

/** Stores the workbook (encrypted) and checks it. Returns the batch with its result. Nothing is posted. */
export async function uploadOnboardingFile(ctx: Ctx, input: { fileName: string; bytes: Buffer }) {
  assertCan(ctx, "onboarding.manage");
  await requireOn(ctx);
  const name = String(input.fileName ?? "").trim().slice(0, 200);
  if (!/\.xlsx$/i.test(name) || name.length < 6) throw new BusinessError("Choose the filled-in onboarding workbook (an Excel .xlsx file).");
  if (!input.bytes.length) throw new BusinessError("The file is empty.");
  if (input.bytes.length > BULK_MAX_BYTES) throw new BusinessError(`The file is larger than ${BULK_MAX_BYTES / 1024 / 1024} MB. Remove rows that are not needed, or onboard in two files.`);
  let key: Buffer;
  try {
    key = documentKey();
  } catch (e) {
    if (e instanceof DocumentKeyError) throw new BusinessError("File storage is not set up on this server, so the workbook cannot be stored safely. Ask the person who looks after the server to set the document encryption key.");
    throw e;
  }
  const id = randomUUID();
  const enc = encryptBytes(input.bytes, key, aad(id));
  const retainUntil = new Date(Date.now() + RETAIN_DAYS * 86_400_000);
  await db.$transaction(async (tx) => {
    await tx.onboardingBatch.create({
      data: { id, organizationId: ctx.orgId, fileName: name, fileSize: input.bytes.length, fileSha256: createHash("sha256").update(input.bytes).digest("hex"), uploadedBy: ctx.name, uploadedByUserId: ctx.userId, retainUntil },
    });
    await tx.onboardingBatchFile.create({ data: { batchId: id, data: enc.data as unknown as Uint8Array<ArrayBuffer>, iv: enc.iv as unknown as Uint8Array<ArrayBuffer>, tag: enc.tag as unknown as Uint8Array<ArrayBuffer> } });
    await logAudit(ctx, { action: "ONBOARDING_BATCH_UPLOADED", entity: "OnboardingBatch", entityId: id, newValue: { size: input.bytes.length, fields: ["file"] } }, tx);
  });
  return checkOnboardingBatch(ctx, id);
}

export async function loadOwned(ctx: Ctx, id: string, tx: Tx = db) {
  const b = await tx.onboardingBatch.findFirst({ where: { id: String(id ?? ""), organizationId: ctx.orgId } });
  if (!b) throw new BusinessError("That onboarding upload was not found.");
  return b;
}

export async function openFile(ctx: Ctx, batch: BatchRow): Promise<Buffer> {
  const f = await db.onboardingBatchFile.findUnique({ where: { batchId: batch.id } });
  if (!f) throw new BusinessError("The stored file is no longer available (it was discarded or has passed its retention date). Upload the workbook again.");
  try {
    return decryptBytes({ data: Buffer.from(f.data), iv: Buffer.from(f.iv), tag: Buffer.from(f.tag) }, documentKey(), aad(batch.id));
  } catch {
    throw new BusinessError("The stored file could not be opened (the encryption key has changed or the file was altered). Upload the workbook again.");
  }
}

/** Reads and checks the stored file again (for example after the company's records changed). Replaces the issue list as a whole. */
export async function checkOnboardingBatch(ctx: Ctx, id: string) {
  assertCan(ctx, "onboarding.manage");
  await requireOn(ctx);
  const batch = await loadOwned(ctx, id);
  if (batch.status === "DISCARDED") throw new BusinessError("That upload was discarded, so it cannot be checked.");
  if (batch.status === "POSTING" || batch.status === "SETUP_POSTED") throw new BusinessError("That upload is being posted or has been posted, so it cannot be checked again.");
  const bytes = await openFile(ctx, batch);
  let parsed: ParsedWorkbook;
  let result: ValidationResult;
  const reference = await loadReference(ctx.orgId);
  try {
    parsed = await readOnboardingWorkbook(bytes);
    result = validateOnboarding(parsed, reference);
  } catch {
    parsed = { meta: null, sheets: {} as ParsedWorkbook["sheets"], fatal: ["The check could not be completed. Try again; if it keeps failing, upload the workbook again."] };
    result = validateOnboarding(parsed, reference);
  }
  const plan = parsed.fatal.length > 0 ? null : planPosting(parsed, reference);
  const unreadable = parsed.fatal.length > 0;
  const status = unreadable ? "UNREADABLE" : result.totalErrors > 0 ? "HAS_ERRORS" : "READY";
  const issues = [...result.issues].sort((a, b) => (sheetRank.get(a.sheet) ?? 99) - (sheetRank.get(b.sheet) ?? 99) || a.row - b.row);
  await db.$transaction(async (tx) => {
    await tx.onboardingIssue.deleteMany({ where: { batchId: batch.id, organizationId: ctx.orgId } });
    for (let i = 0; i < issues.length; i += ISSUE_CHUNK) {
      await tx.onboardingIssue.createMany({
        data: issues.slice(i, i + ISSUE_CHUNK).map((x: Issue) => ({ batchId: batch.id, organizationId: ctx.orgId, sheet: x.sheet, row: x.row, field: x.field ?? null, column: x.column ?? null, severity: x.severity, code: x.code, message: x.message })),
      });
    }
    await tx.onboardingBatch.update({
      where: { id: batch.id },
      data: {
        status,
        templateVersion: parsed.meta?.templateVersion || null,
        schemaHash: parsed.meta?.schemaHash || null,
        modules: parsed.meta?.modules.join(",") ?? "",
        summary: toJson({ sheets: result.sheets, overQuota: result.overQuota, wageFloor: result.wageFloor }),
        plan: plan ? toJson(planSummary(plan)) : Prisma.DbNull,
        errorCount: result.totalErrors,
        warningCount: result.totalWarnings,
        issuesTruncated: result.truncated,
        overQuotaSites: result.overQuota.sites,
        overQuotaGuards: result.overQuota.guards,
        checkedAt: new Date(),
        checkCount: { increment: 1 },
      },
    });
    await logAudit(ctx, { action: "ONBOARDING_BATCH_CHECKED", entity: "OnboardingBatch", entityId: batch.id, newValue: { status, errors: result.totalErrors, warnings: result.totalWarnings, rows: Object.values(result.sheets).reduce((n, s) => n + s.rows, 0), fields: ["status"] } }, tx);
  });
  return shape(await loadOwned(ctx, id));
}

/** Sets the upload aside: the stored file is deleted, the batch and its issue list stay for the record. */
export async function discardOnboardingBatch(ctx: Ctx, id: string) {
  assertCan(ctx, "onboarding.manage");
  const batch = await loadOwned(ctx, id);
  if (batch.status === "DISCARDED") return shape(batch);
  if (batch.status === "POSTING") throw new BusinessError("That upload is being posted right now, so it cannot be discarded.");
  await db.$transaction(async (tx) => {
    await tx.onboardingBatchFile.deleteMany({ where: { batchId: batch.id } });
    await tx.onboardingBatch.update({ where: { id: batch.id }, data: { status: "DISCARDED", discardedAt: new Date(), discardedBy: ctx.name, discardedByUserId: ctx.userId } });
    await logAudit(ctx, { action: "ONBOARDING_BATCH_DISCARDED", entity: "OnboardingBatch", entityId: batch.id, newValue: { fields: ["status", "file"] } }, tx);
  });
  return shape(await loadOwned(ctx, id));
}

// ───────────────────────────── reading ─────────────────────────────

export async function listOnboardingBatches(ctx: Ctx) {
  assertCan(ctx, "onboarding.manage");
  const rows = await db.onboardingBatch.findMany({ where: { organizationId: ctx.orgId }, orderBy: { uploadedAt: "desc" }, take: 50 });
  return rows.map(shape);
}

export async function getOnboardingBatch(ctx: Ctx, id: string) {
  assertCan(ctx, "onboarding.manage");
  return shape(await loadOwned(ctx, id));
}

export async function listOnboardingIssues(ctx: Ctx, id: string, q: { sheet?: string; severity?: string; page?: number } = {}) {
  assertCan(ctx, "onboarding.manage");
  await loadOwned(ctx, id);
  const where: Prisma.OnboardingIssueWhereInput = {
    batchId: id,
    organizationId: ctx.orgId,
    ...(q.sheet && (q.sheet === "FILE" || (DATA_SHEETS as string[]).includes(q.sheet)) ? { sheet: q.sheet } : {}),
    ...(q.severity === "ERROR" || q.severity === "WARNING" || q.severity === "INFO" ? { severity: q.severity } : {}),
  };
  const page = Math.max(1, Math.floor(q.page ?? 1));
  const [total, rows] = await Promise.all([
    db.onboardingIssue.count({ where }),
    db.onboardingIssue.findMany({ where, orderBy: [{ severity: "asc" }, { sheet: "asc" }, { row: "asc" }, { id: "asc" }], skip: (page - 1) * ISSUES_PAGE, take: ISSUES_PAGE }),
  ]);
  return { total, page, pageSize: ISSUES_PAGE, issues: rows };
}

/** Every problem as a CSV file (sheet, row, column, severity, what is wrong). No personal value is in it, so it can be shared with whoever fixes the workbook. */
export async function onboardingErrorReportCsv(ctx: Ctx, id: string): Promise<string> {
  assertCan(ctx, "onboarding.manage");
  const batch = await loadOwned(ctx, id);
  const rows = await db.onboardingIssue.findMany({ where: { batchId: batch.id, organizationId: ctx.orgId }, orderBy: [{ sheet: "asc" }, { row: "asc" }, { id: "asc" }] });
  const sorted = [...rows].sort((a, b) => (sheetRank.get(a.sheet) ?? 99) - (sheetRank.get(b.sheet) ?? 99) || a.row - b.row);
  const lines = [["Sheet", "Row", "Column", "Severity", "What is wrong"].map(csvField).join(",")];
  for (const r of sorted) lines.push([r.sheet, r.row || "", r.column ?? "", r.severity === "ERROR" ? "Error" : r.severity === "WARNING" ? "Warning" : "Information", r.message].map((v) => csvField(String(v))).join(","));
  if (batch.issuesTruncated) lines.push(["", "", "", "Note", `The list stops at ${rows.length.toLocaleString("en-NG")} problems; fix these, upload again, and the rest will be listed.`].map(csvField).join(","));
  return `${lines.join("\r\n")}\r\n`;
}

const MASKED = new Set(["nin", "account_no", "rsa_pin", "tin", "nhf_no"]);
const mask = (v: string) => (v.length > 4 ? `${"*".repeat(Math.min(v.length - 4, 8))}${v.slice(-4)}` : v ? "****" : "");

/**
 * The rows that have a problem, as a workbook for the person who fixes them: one sheet per data sheet, the workbook row number, what is wrong, and the row's own values with the
 * wrong cells coloured. A NIN, account number, RSA PIN, TIN or NHF number is shown only by its last four digits. At most 5,000 rows a sheet.
 */
export async function onboardingRowsToFixXlsx(ctx: Ctx, id: string): Promise<Buffer> {
  assertCan(ctx, "onboarding.manage");
  const batch = await loadOwned(ctx, id);
  const parsed = await readOnboardingWorkbook(await openFile(ctx, batch));
  const issues = await db.onboardingIssue.findMany({ where: { batchId: batch.id, organizationId: ctx.orgId, severity: { in: ["ERROR", "WARNING"] }, row: { gt: 0 } } });
  const bySheet = new Map<string, Map<number, typeof issues>>();
  for (const i of issues) {
    const rows = bySheet.get(i.sheet) ?? new Map<number, typeof issues>();
    rows.set(i.row, [...(rows.get(i.row) ?? []), i]);
    bySheet.set(i.sheet, rows);
  }
  const wb = new ExcelJS.Workbook();
  wb.creator = "WorkforcePay";
  const red: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFC7CE" } };
  const amber: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFEB9C" } };
  for (const def of sheetDefs()) {
    const rowsWithIssues = bySheet.get(def.key);
    if (!rowsWithIssues || !parsed.sheets[def.key]?.present) continue;
    const ws = wb.addWorksheet(def.key.slice(0, 31));
    ws.addRow(["Row", "What is wrong", ...def.fields.map((f) => f.label)]).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1, xSplit: 2 }];
    ws.getColumn(1).width = 7;
    ws.getColumn(2).width = 60;
    let n = 0;
    for (const r of parsed.sheets[def.key].rows) {
      const found = rowsWithIssues.get(r.row);
      if (!found) continue;
      if (++n > 5000) break;
      const row = ws.addRow([r.row, found.map((f) => `${f.severity === "ERROR" ? "Error" : "Warning"}: ${f.message}`).join("\n"), ...def.fields.map((f) => (MASKED.has(f.key) ? mask(r.values[f.key] ?? "") : r.values[f.key] ?? ""))]);
      row.getCell(2).alignment = { wrapText: true, vertical: "top" };
      for (const f of found) {
        const at = def.fields.findIndex((x) => x.key === f.field);
        if (at >= 0) row.getCell(at + 3).fill = f.severity === "ERROR" ? red : amber;
      }
    }
  }
  if (!wb.worksheets.length) wb.addWorksheet("Nothing to fix").addRow(["No row has a problem."]);
  await logAudit(ctx, { action: "ONBOARDING_ROWS_EXPORTED", entity: "OnboardingBatch", entityId: batch.id, newValue: { fields: ["rows to fix"] } });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export const ONBOARDING_SHEETS: readonly SheetKey[] = DATA_SHEETS;
