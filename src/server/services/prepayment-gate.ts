/**
 * The gate of the two-stage reconciliation (payroll controls P6; plan docs/plans/payroll-two-stage-reconciliation-p6.md).
 *
 * The two stages apply to a payroll only where payroll controls are on AND the payroll was approved under the P5 rules (it carries an approved fingerprint). Anything else keeps the
 * single tie-out it always had, so a payroll already in flight is never trapped. Kept apart from the certification itself so payments.ts can use the gate without a cycle.
 */
import { BusinessError, db, type Tx } from "./_base";
import { payrollReviewRequired } from "./payroll-controls";

type Client = Tx | typeof db;

export async function twoStageApplies(orgId: string, run: { approvedFingerprint: string | null }, client: Client = db): Promise<boolean> {
  if (!run.approvedFingerprint) return false;
  return payrollReviewRequired(orgId, client);
}

/** Refuses the release of a batch until the payroll has been certified as reconciled before payment. Does nothing where the two stages do not apply. */
export async function assertPrePaymentCertified(orgId: string, run: { approvedFingerprint: string | null; prePaymentReconciledAt: Date | null }): Promise<void> {
  if (!(await twoStageApplies(orgId, run))) return;
  if (run.prePaymentReconciledAt) return;
  throw new BusinessError("This payroll's figures have not been reconciled before payment. Someone other than the person who prepared, submitted or approved it has to certify that the payslips, the ledger and the payments agree first.");
}
