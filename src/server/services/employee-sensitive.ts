/**
 * D8-3 and D8-4 (docs/plans/d8-foundation.md): an employee's national ID number held sealed, found by its keyed hash, shown masked, and revealed only to someone allowed, with a reason that is kept.
 *
 * What is stored for a number: the sealed value (Employee.ninEnc), its hash (ninHash, for exact matching inside the company) and its last four characters (ninLast4, for display). The number itself is
 * never in the audit log, an issue message or an error. There is no search by part of a number.
 *
 * Not here yet (later slices): sealing the existing bank, tax and pension columns, and any screen or import that writes a number. Whatever writes one calls `protectEmployeeNin` (or `protectValue`
 * for the other kinds) and stores the result in the same step as the rest of the row.
 */
import type { Ctx } from "@/lib/auth/context";
import type { HashKind } from "@/lib/field-crypto";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";
import { hashValue, openValue, protectValue } from "./field-keys";

export const SENSITIVE_REVEAL = "SENSITIVE_REVEAL";
const MIN_REASON = 15;

/** The three values to store with an employee's national ID number. The employee's id must already exist (it is part of what the sealed value is bound to). */
export async function protectEmployeeNin(orgId: string, employeeId: string, nin: string): Promise<{ ninEnc: string; ninHash: string; ninLast4: string }> {
  const p = await protectValue(orgId, "NIN", { table: "Employee", column: "ninEnc", rowId: employeeId }, nin);
  if (!p) throw new BusinessError("There is no national ID number to store.");
  return { ninEnc: p.enc, ninHash: p.hash, ninLast4: p.last4 };
}

const HASH_COLUMN = { NIN: "ninHash", BANK_ACCOUNT: "accountNumberHash", TAX_ID: "taxIdHash", PENSION_PIN: "pensionPinHash" } as const satisfies Record<HashKind, string>;

/** Who else in this company holds the same number, found by its hash. Never looks at another company, and a blank matches nobody. */
export async function findEmployeesWithSameValue(ctx: Ctx, kind: HashKind, value: string | null | undefined) {
  assertCan(ctx, "employee.sensitive");
  const hash = await hashValue(ctx.orgId, kind, value);
  if (!hash) return [];
  return db.employee.findMany({
    where: { organizationId: ctx.orgId, [HASH_COLUMN[kind]]: hash },
    select: { id: true, employeeNumber: true, firstName: true, lastName: true, status: true },
    orderBy: { employeeNumber: "asc" },
  });
}

/**
 * Shows the whole number to one person who needs it: they must hold the right to see sensitive details and give a reason (a sentence at least). The reveal is recorded with who, whose, and why,
 * before the number is returned; if it cannot be recorded, nothing is returned.
 */
export async function revealEmployeeNin(ctx: Ctx, employeeId: string, reason: string): Promise<string> {
  assertCan(ctx, "employee.sensitive");
  const why = (reason ?? "").trim();
  if (why.length < MIN_REASON) throw new BusinessError(`Give a reason for seeing the whole number (at least ${MIN_REASON} characters). It is recorded.`);
  const e = await db.employee.findFirst({ where: { id: employeeId, organizationId: ctx.orgId }, select: { id: true, ninEnc: true } });
  if (!e) throw new BusinessError("Employee not found.");
  if (!e.ninEnc) throw new BusinessError("No national ID number is held for this employee.");
  const value = await openValue(ctx.orgId, { table: "Employee", column: "ninEnc", rowId: e.id }, e.ninEnc);
  if (!value) throw new BusinessError("No national ID number is held for this employee.");
  await logAudit(ctx, { action: SENSITIVE_REVEAL, entity: "Employee", entityId: e.id, newValue: { field: "nin" }, reason: why });
  return value;
}
