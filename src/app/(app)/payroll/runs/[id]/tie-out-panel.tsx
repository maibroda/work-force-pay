import { can } from "@/lib/auth/permissions";
import type { Ctx } from "@/lib/auth/context";
import { isRunFrom, runStatusRank } from "@/lib/run-status";
import { fmtDate } from "@/lib/dates";
import { koboToNumber, type Kobo } from "@/lib/money-exact";
import { naira } from "@/lib/money";
import { PAYMENT_STATE_LABEL, type PaymentState } from "@/lib/payroll/payment-state";
import type { TieOutFigureSet } from "@/server/services/payroll-tie-out";
import { ActionButton } from "@/components/action-button";
import { Section } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, THead, TH, TR } from "@/components/ui/table";
import { certifyPrePaymentAction, recordTieOutAction } from "@/app/actions/payroll";

const PAYMENT_TONE: Record<PaymentState, "gray" | "blue" | "amber" | "green" | "red"> = { UNPAID: "gray", PROCESSING: "blue", PARTIALLY_PAID: "amber", PAID: "green", FAILED: "red" };

type Run = { id: string; status: string; tieOutBy: string | null; tieOutAt: Date | null; prePaymentReconciledBy: string | null; prePaymentReconciledAt: Date | null };

/** The payment state, and the three-way tie-out: payslips, ledger and bank payments, equal to the kobo. Shown once the payroll is locked. */
export function TieOutPanel({ ctx, run, figures, paymentState, twoStage, awaitingPayment }: { ctx: Ctx; run: Run; figures: TieOutFigureSet; paymentState: PaymentState; twoStage: boolean; awaitingPayment: string | null }) {
  const tied = runStatusRank(run.status) >= runStatusRank("RECONCILED");
  const canRecord = can(ctx.role, twoStage ? "payroll.reconcile" : "payment.manage") && !tied && isRunFrom(run.status, "LOCKED") && (!twoStage || run.prePaymentReconciledAt !== null);
  const canCertify = twoStage && can(ctx.role, "payroll.reconcile") && run.status === "LOCKED" && run.prePaymentReconciledAt === null;
  const row = (label: string, k: Kobo | null, note?: string) => (
    <TR>
      <TD>{label}</TD>
      <TD className="text-right">{k === null ? "not available" : naira(koboToNumber(k))}</TD>
      <TD className="text-xs text-muted-foreground">{note ?? ""}</TD>
    </TR>
  );
  return (
    <Section
      title="Payment and tie-out"
      description="The payslips, the ledger and the bank payments must agree to the kobo before this payroll is marked Reconciled."
      actions={
        <span className="flex items-center gap-2">
          <Badge tone={PAYMENT_TONE[paymentState]}>{PAYMENT_STATE_LABEL[paymentState]}</Badge>
          {tied ? <Badge tone="green">Reconciled</Badge> : figures.problems.length ? <Badge tone="amber">Does not agree yet</Badge> : <Badge tone="green">Agrees</Badge>}
        </span>
      }
    >
      <Table>
        <THead>
          <TR>
            <TH>Figure</TH>
            <TH className="text-right">Net pay</TH>
            <TH />
          </TR>
        </THead>
        <TBody>
          {row("Payslips (net pay of every employee)", figures.payslips)}
          {row("Ledger (net salaries payable)", figures.ledger)}
          {row(twoStage ? "Bank (payments proved paid by a bank statement or the bank's reference)" : "Bank (payments in the payment batches)", figures.bank)}
        </TBody>
      </Table>
      {twoStage && (
        <div className="mt-3 text-sm">
          {run.prePaymentReconciledAt ? (
            <p>
              Reconciled <b>before payment</b> by <b>{run.prePaymentReconciledBy}</b> on {fmtDate(run.prePaymentReconciledAt)}. The tie-out below is the second stage, after payment, and needs proof that the money was paid.
            </p>
          ) : (
            <p className="text-amber-800">Not yet reconciled before payment. No payment batch can be released until someone who did not prepare, submit or approve this payroll certifies it.</p>
          )}
          {canCertify && (
            <div className="mt-2">
              <ActionButton action={certifyPrePaymentAction.bind(null, run.id)} variant="outline">
                Certify reconciled before payment
              </ActionButton>
              <p className="mt-1 text-xs text-muted-foreground">Checks the payslips, the ledger and the payments line by line, and the bank file. Every attempt is written to the audit log.</p>
            </div>
          )}
        </div>
      )}
      {!tied && figures.problems.length > 0 && (
        <ul className="mt-3 list-disc pl-5 text-sm text-amber-800">
          {figures.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {tied ? (
        <p className="mt-3 text-sm">
          Tied out by <b>{run.tieOutBy}</b>
          {run.tieOutAt ? ` on ${fmtDate(run.tieOutAt)}` : ""}. This is not the comparison with the previous payroll, and not the matching of payments to the bank statement.
        </p>
      ) : awaitingPayment ? (
        <p className="mt-3 text-sm text-amber-800">{awaitingPayment}</p>
      ) : (
        canRecord && (
          <div className="mt-3">
            <ActionButton action={recordTieOutAction.bind(null, run.id)} variant="outline">
              Record tie-out
            </ActionButton>
            <p className="mt-1 text-xs text-muted-foreground">Recording is refused unless the three figures are equal to the kobo. Every attempt is written to the audit log.</p>
          </div>
        )
      )}
    </Section>
  );
}
