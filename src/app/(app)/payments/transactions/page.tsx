import { requirePage } from "@/lib/auth/session";
import { listBatches, listTransactions } from "@/server/services/payments";
import { can } from "@/lib/auth/permissions";
import { ActionButton } from "@/components/action-button";
import { recordPaymentOutcomeAction, retryPaymentAction } from "@/app/actions/payroll";
import { recordSensitiveAccess } from "@/server/services/sensitive-access";
import { payAgainOptions } from "@/server/services/payment-integrity";
import { naira } from "@/lib/money";
import { fullName } from "@/lib/utils";
import { FilterBar, FilterField, PageHeader, Section, Empty } from "@/components/page";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Select } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const ctx = await requirePage("payroll.view");
  const manage = can(ctx.role, "payment.manage");
  const sp = await searchParams;
  const [batches, txns] = await Promise.all([listBatches(ctx), listTransactions(ctx, sp.batchId)]);
  if (txns.length) await recordSensitiveAccess(ctx, { kind: "PAYMENTS", ref: "transactions", count: txns.length });
  const rejected = manage ? await payAgainOptions(ctx, txns.filter((t) => t.status === "REJECTED").map((t) => t.id)) : {};
  return (
    <>
      <PageHeader title="Payment transactions" />
      <FilterBar>
        <FilterField label="Batch">
          <Select name="batchId" defaultValue={sp.batchId ?? ""}>
            <option value="">All</option>
            {batches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.batchNumber} — {b.bankName} ({b.run.period.name})
              </option>
            ))}
          </Select>
        </FilterField>
      </FilterBar>
      <Section title={`${txns.length} transaction(s)`} flush>
        <Table>
          <THead>
            <TR>
              <TH>Batch</TH>
              <TH>Employee</TH>
              <TH>Bank</TH>
              <TH>Account</TH>
              <TH>Account name</TH>
              <TH className="text-right">Amount</TH>
              <TH>Bank ref.</TH>
              <TH>Status</TH>
              <TH>Bank matched</TH>
              {manage && <TH />}
            </TR>
          </THead>
          <TBody>
            {txns.map((t) => (
              <TR key={t.id}>
                <TD className="font-mono text-xs">{t.batch.batchNumber}</TD>
                <TD>
                  {t.employee.employeeNumber} — {fullName(t.employee)}
                </TD>
                <TD>{t.bankName ?? "—"}</TD>
                <TD className="font-mono text-xs">{t.accountNumber ?? <Badge tone="red">missing</Badge>}</TD>
                <TD className="text-xs">{t.accountName ?? "—"}</TD>
                <TD className="text-right">{naira(t.amount)}</TD>
                <TD className="font-mono text-xs">{t.bankReference ?? "—"}</TD>
                <TD>
                  <StatusBadge status={t.status} />
                </TD>
                <TD>{t.reconciled ? <Badge tone="green">Yes</Badge> : <Badge>No</Badge>}</TD>
                {manage && (
                  <TD>
                    <div className="flex flex-wrap gap-1">
                      {t.status === "PENDING" && (
                        <>
                          <ActionButton action={recordPaymentOutcomeAction.bind(null, t.id, "FAILED")} reason reasonPlaceholder="Why it failed" variant="outline">
                            Failed
                          </ActionButton>
                          <ActionButton action={recordPaymentOutcomeAction.bind(null, t.id, "REJECTED")} reason reasonPlaceholder="Why the bank refused it" variant="outline">
                            Rejected
                          </ActionButton>
                        </>
                      )}
                      {t.status === "FAILED" && !t.retries.length && (
                        <>
                          <ActionButton action={retryPaymentAction.bind(null, t.id)} variant="outline">
                            Try again
                          </ActionButton>
                          <ActionButton action={recordPaymentOutcomeAction.bind(null, t.id, "PAID")} reason reasonPlaceholder="How the bank confirmed it was paid" variant="outline">
                            Paid late
                          </ActionButton>
                        </>
                      )}
                      {(() => {
                        const again = rejected[t.id];
                        if (!again) return null;
                        if ("problem" in again) return <p className="w-56 whitespace-normal text-xs text-muted-foreground">{again.problem}</p>;
                        return (
                          <ActionButton action={retryPaymentAction.bind(null, t.id)} variant="outline">
                            Pay again to account ending {again.accountLast4}
                          </ActionButton>
                        );
                      })()}
                      {t.retries.length > 0 && <Badge>Tried again</Badge>}
                    </div>
                  </TD>
                )}
              </TR>
            ))}
          </TBody>
        </Table>
        {!txns.length && <Empty>No transactions.</Empty>}
      </Section>
    </>
  );
}
