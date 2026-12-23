/**
 * NOBODY APPROVES WHAT THEY ENTERED (docs/plans/self-approval-guard.md). Overtime, deductions, other earnings, arrears, staff movements, staff exits and leave entered for somebody else
 * are approved by a different person. So that a small company is not stuck, the ONLY person who holds the right may approve their own entry with a written reason, and the record is
 * flagged: the same rule, and the same code, as for sanctions (src/lib/second-person.ts).
 */
import type { Ctx } from "@/lib/auth/context";
import type { Permission } from "@/lib/auth/permissions";
import { enteredBy, secondPerson, type OwnEntry } from "@/lib/second-person";
import { BusinessError } from "./_base";
import { otherHolders } from "./second-person";

export interface EntryCheck {
  /** The account that entered the record; empty on records entered before accounts were kept. */
  makerUserId: string | null;
  /** The name on the record, compared only when there is no account. */
  makerName: string | null;
  permission: Permission | Permission[];
  reason: string | null | undefined;
  /** "entered this overtime" */
  did: string;
  /** People who could approve this one record without holding the permission for every record (a guard's own supervisor, for leave). */
  extraHolders?: number;
}

/** Refuses the maker while somebody else could approve; otherwise says what to store about the exception. */
export async function assertMayApproveEntry(ctx: Ctx, x: EntryCheck): Promise<{ approvedSingleHolder: boolean; approvedSingleReason: string | null }> {
  const samePerson = enteredBy(ctx, x.makerUserId, x.makerName);
  const others = samePerson ? (await otherHolders(ctx, x.permission)) + (x.extraHolders ?? 0) : 0;
  const verdict = secondPerson({ samePerson, otherHolders: others, reason: x.reason, did: x.did, does: "approves it" });
  if (!verdict.ok) throw new BusinessError(verdict.error);
  return { approvedSingleHolder: verdict.singleHolder, approvedSingleReason: verdict.singleHolder ? x.reason!.trim() : null };
}

/** For screens: whether the approve button is offered on each row, and whether it asks for a reason. The service checks again. */
export async function ownEntryStates(ctx: Ctx, permission: Permission | Permission[]): Promise<(makerUserId: string | null, makerName: string | null) => OwnEntry> {
  const alone = (await otherHolders(ctx, permission)) === 0;
  return (makerUserId, makerName) => (!enteredBy(ctx, makerUserId, makerName) ? "no" : alone ? "reason" : "blocked");
}
