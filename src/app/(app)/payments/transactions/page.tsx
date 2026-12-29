import { requirePage } from "@/lib/auth/session";
import { listBatches, listTransactions } from "@/server/services/payments";
import { can } from "@/lib/auth/permissions";
import { ActionButton } from "@/components/action-button";
import { approvePaidOutsideBankAction, confirmPaymentAction, declinePaidOutsideBankAction, recordPaymentOutcomeAction, recordReturnedPaymentAction, requestPaidOutsideBankAction, retryPaymentAction } from "@/app/actions/payroll";
import { paidOutsideBankOptions } from "@/server/services/paid-outside-bank";
import { recordSensitiveAccess } from "@/server/services/sensitive-access";
import { payAgainOptions, paymentConfirmOptions } from "@/server/services/payment-integrity";
import { SmartForm } from "@/components/smart-form";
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
  const refused = txns.filter((t) => t.status === "REJECTED" || t.status === "RETURNED").map((t) => t.id);
  const rejected = manage ? await payAgainOptions(ctx, refused) : {};
  const unproved = manage ? await paymentConfirmOptions(ctx, txns.filter((t) => t.status === "PAID").map((t) => t.id)) : {};
  const outside = manage ? await paidOutsideBankOptions(ctx, refused) : {};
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
                  {t.status === "PAID" && t.outsideBankRequests.length > 0 && <Badge className="mt-1">Paid outside the bank</Badge>}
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
                      {(() => {
                        const option = outside[t.id];
                        if (!option) return null;
                        const request = option.request;
                        if (!request)
                          return option.canAsk ? (
                            <details className="w-64 whitespace-normal">
                              <summary className="cursor-pointer text-xs underline">Paid outside the bank</summary>
                              <SmartForm
                                columns={1}
                                fields={[
                                  { name: "reference", label: "Cheque, receipt or transfer reference", type: "text", required: true },
                                  { name: "reason", label: "Why it was paid this way", type: "text", required: true },
                                ]}
                                action={requestPaidOutsideBankAction.bind(null, t.id)}
                                submitLabel="Send for approval"
                              />
                            </details>
                          ) : null;
                        return (
                          <div className="w-64 space-y-1 whitespace-normal text-xs">
                            <p>
                              Paid outside the bank, waiting for approval. Reference <span className="font-mono">{request.reference}</span>: {request.reason} (asked by {request.requestedBy})
                            </p>
                            {request.canDecide && !request.canApprove && <p className="text-muted-foreground">You prepared or submitted this payroll, so someone else has to approve it.</p>}
                            {request.canDecide && (
                              <div className="flex flex-wrap gap-1">
                                {request.canApprove && (
                                  <ActionButton action={approvePaidOutsideBankAction.bind(null, request.id)} variant="outline">
                                    Approve
                                  </ActionButton>
                                )}
                                <ActionButton action={declinePaidOutsideBankAction.bind(null, request.id)} reason reasonPlaceholder="Why it is declined" variant="outline">
                                  Decline
                                </ActionButton>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                      {(() => {
                        const confirm = unproved[t.id];
                        if (!confirm) return null;
                        if (confirm.problem) return <p className="w-56 whitespace-normal text-xs text-muted-foreground">{confirm.problem}</p>;
                        return (
                          <details className="w-64 whitespace-normal">
                            <summary className="cursor-pointer text-xs underline">Confirm with bank reference</summary>
                            <SmartForm
                              columns={1}
                              fields={[
                                { name: "evidence", label: "Bank's reference", type: "text", required: true },
                                { name: "reason", label: "Where you saw it", type: "text", required: true },
                              ]}
                              action={confirmPaymentAction.bind(null, t.id)}
                              submitLabel="Confirm paid"
                            />
                          </details>
                        );
                      })()}
                      {t.status === "PAID" &&
                        !t.retries.length &&
                        (t.batch.paidByUserId === ctx.userId ? (
                          <p className="w-56 whitespace-normal text-xs text-muted-foreground">You released this batch, so someone else records it if the bank sends it back.</p>
                        ) : ctx.employeeId === t.employeeId ? (
                          <p className="w-56 whitespace-normal text-xs text-muted-foreground">This is your own salary, so someone else records it if the bank sends it back.</p>
                        ) : (
                          <details className="w-64 whitespace-normal">
                            <summary className="cursor-pointer text-xs underline">Sent back by the bank</summary>
                            <SmartForm
                              columns={1}
                              fields={[
                                { name: "evidence", label: "Bank's reference for the return", type: "text", required: true },
                                { name: "reason", label: "Why the bank sent it back", type: "text", required: true },
                              ]}
                              action={recordReturnedPaymentAction.bind(null, t.id)}
                              submitLabel="Record the return"
                            />
                          </details>
                        ))}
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
