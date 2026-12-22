import type { Ctx } from "@/lib/auth/context";
import { watDate } from "@/lib/payroll/hourly";
import { readOnboardingWorkbook } from "@/lib/bulk-onboarding/reader";
import { staffPreflight, type PreflightRefusal } from "@/lib/bulk-onboarding/staff-preflight";
import { validateOnboarding } from "@/lib/bulk-onboarding/validate";
import { assertCan, BusinessError, db } from "./_base";
import { hashValue } from "./field-keys";
import { loadOwned, loadReference, openFile, requireOn } from "./onboarding-batch";
import { numberingRuleFor } from "./numbering";

/**
 * Bulk onboarding 3b-4a (docs/plans/bulk-onboarding-3b4-guards-posting.md, sections 2 and 3): the PRE-FLIGHT before the guards are posted. It READS and decides; it writes nothing, not even an audit
 * entry, and makes no person, deployment, ledger row or request. The decisions themselves are in the pure `staffPreflight`; this loads what the company already holds and hands it over.
 *
 *  - A DIFFERENT person from the uploader, holding the right to post, and the bulk onboarding switch must be on. Another company's batch is "not found".
 *  - The batch must have its setup sheets posted (SETUP_POSTED), or an earlier guards posting that stopped (STAFF_POST_FAILED), so that clients, sites and contracts exist.
 *  - The stored file is read and checked AGAIN now; any error stops the step. The checker's INFO "will update that person" for a staff number already in the company is not accepted here: posting never
 *    changes an existing person, so that number is refused (STAFF_NUMBER_TAKEN) unless this batch made that person.
 *  - A person this batch already made is recognised from the batch's own ledger (kind EMPLOYEE, keyed by the staff number), so posting again resumes.
 *  - A national ID number already held by someone else is found by its keyed hash (the same hash the sensitive-field service uses), in this company only. The number itself is never put in a result.
 *  - A bank account already held is found with the same lookup the upload check uses (the company's own employees only). Bank requests still waiting for approval are not looked at.
 *  - The result carries counts, row numbers, column headings and codes. Never a name, a national ID number, an account number or a PIN.
 */
export interface StaffPreflightView {
  ok: boolean;
  guards: number;
  /** Guards this batch already made and a re-post would skip. */
  alreadyMade: number;
  refusals: PreflightRefusal[];
}

export async function preflightStaffPosting(ctx: Ctx, id: string): Promise<StaffPreflightView> {
  assertCan(ctx, "onboarding.post");
  await requireOn(ctx);
  const batch = await loadOwned(ctx, id);
  if (batch.uploadedByUserId === ctx.userId) throw new BusinessError("A different person must post this workbook: the person who uploaded it cannot also post it.");
  if (batch.status === "STAFF_POSTED") throw new BusinessError("The guards in this workbook have already been posted.");
  if (batch.status === "STAFF_POSTING") throw new BusinessError("The guards in this workbook are being posted right now.");
  if (batch.status !== "SETUP_POSTED" && batch.status !== "STAFF_POST_FAILED") throw new BusinessError("Post the setup sheets of this workbook first. The guards can be posted only after their clients and sites exist.");

  const parsed = await readOnboardingWorkbook(await openFile(ctx, batch));
  const reference = await loadReference(ctx.orgId);
  const checked = validateOnboarding(parsed, reference);
  if (parsed.fatal.length || checked.totalErrors > 0) throw new BusinessError(`The file no longer passes its check (${checked.totalErrors} error(s)). Nothing was posted. Check it again and fix what is listed.`);

  const rows = parsed.sheets.GUARDS?.rows ?? [];
  const numbers = rows.map((r) => (r.values.staff_no ?? "").trim()).filter(Boolean);
  const made = new Set((await db.onboardingPostedItem.findMany({ where: { batchId: batch.id, organizationId: ctx.orgId, kind: "EMPLOYEE" }, select: { naturalKey: true } })).map((l) => l.naturalKey));
  const inCompany = await db.employee.findMany({ where: { organizationId: ctx.orgId, employeeNumber: { in: numbers } }, select: { employeeNumber: true } });
  const existingNumbers = new Map(inCompany.map((e) => [e.employeeNumber, { fromThisBatch: made.has(e.employeeNumber) }] as const));

  // who holds each national ID number in the file: the hash is made with this company's own key, and matched inside this company only
  const ninHolders = new Map<string, string>();
  const byHash = new Map<string, string>();
  for (const nin of new Set(rows.map((r) => (r.values.nin ?? "").trim()).filter(Boolean))) {
    const h = await hashValue(ctx.orgId, "NIN", nin);
    if (h) byHash.set(h, nin);
  }
  if (byHash.size) {
    const holders = await db.employee.findMany({ where: { organizationId: ctx.orgId, ninHash: { in: [...byHash.keys()] } }, select: { ninHash: true, employeeNumber: true }, orderBy: { employeeNumber: "asc" } });
    for (const h of holders) {
      const nin = h.ninHash ? byHash.get(h.ninHash) : undefined;
      if (nin && !ninHolders.has(nin)) ninHolders.set(nin, h.employeeNumber);
    }
  }

  const shiftMapping = batch.shiftMapping && typeof batch.shiftMapping === "object" && !Array.isArray(batch.shiftMapping) ? (batch.shiftMapping as Record<string, string>) : null;
  const result = staffPreflight(parsed, {
    today: watDate(new Date()),
    contractRates: reference.contractRates ?? [],
    shiftMapping,
    numberRule: await numberingRuleFor(ctx.orgId, "EMPLOYEE"),
    existingNumbers,
    ninHolders,
    accountHolders: reference.existing.accounts,
  });
  return { ok: result.ok, guards: rows.length, alreadyMade: numbers.filter((n) => made.has(n) && existingNumbers.has(n)).length, refusals: result.refusals };
}
