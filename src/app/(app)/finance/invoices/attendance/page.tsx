import { requirePage } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { BusinessError } from "@/server/services/_base";
import { invoiceApprovalRequired, previewAttendanceInvoice } from "@/server/services/billing";
import { fmtDate } from "@/lib/dates";
import { naira } from "@/lib/money";
import { PageHeader, Section } from "@/components/page";
import { ActionButton } from "@/components/action-button";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { createAttendanceInvoiceAction } from "@/app/actions/billing";

type SP = Record<string, string | undefined>;
const blank = (x: string | undefined) => x === undefined || x.trim() === "";

/** A finished month's invoice, made from locked attendance and not from a payroll run (E3b). The page shows exactly what would be made, or the plain reason it cannot be made yet, before anything is saved. */
export default async function AttendanceInvoicePage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePage("payment.manage");
  const sp = await searchParams;
  const [clients, approvalRequired] = await Promise.all([
    db.client.findMany({ where: { organizationId: ctx.orgId, contracts: { some: { invoiceBasis: "ATTENDANCE_LOCKED" } } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    invoiceApprovalRequired(db, ctx.orgId),
  ]);
  const asked = !blank(sp.clientId) && !blank(sp.month);
  const input = { clientId: sp.clientId ?? "", month: sp.month ?? "", invoiceDate: blank(sp.invoiceDate) ? undefined : sp.invoiceDate, vatPct: blank(sp.vatPct) ? undefined : Number(sp.vatPct), whtPct: blank(sp.whtPct) ? undefined : Number(sp.whtPct) };
  let plan: Awaited<ReturnType<typeof previewAttendanceInvoice>> | null = null;
  let refusal: string | null = null;
  if (asked) {
    try {
      plan = await previewAttendanceInvoice(ctx, input);
    } catch (e) {
      if (e instanceof BusinessError) refusal = e.message;
      else throw e;
    }
  }
  return (
    <>
      <PageHeader
        title="New invoice from attendance"
        crumbs={[{ href: "/finance/invoices", label: "Billing & receivables" }]}
        description={
          (approvalRequired ? "It is saved as a draft; someone else has to approve it before it is numbered and posted. " : "Your company does not require approval, so it is numbered and posted as soon as you make it. ") +
          "It bills what payroll would bill for the same days, for the contracts set to be invoiced from locked attendance, once per client and month."
        }
      />
      <Section title="Which client and month">
        {clients.length === 0 ? (
          <p className="text-sm text-muted-foreground">No client has a contract set to be invoiced from locked attendance yet. Set one on the Contracts page (Invoice needs).</p>
        ) : (
          <form method="get" className="grid max-w-3xl gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="clientId">Client</Label>
              <Select id="clientId" name="clientId" defaultValue={sp.clientId ?? ""} required>
                <option value="">Choose the client</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="month">Month (a finished month)</Label>
              <Input id="month" name="month" type="month" defaultValue={sp.month ?? ""} required />
            </div>
            <div>
              <Label htmlFor="invoiceDate">Invoice date (blank: the last day of the month)</Label>
              <Input id="invoiceDate" name="invoiceDate" type="date" defaultValue={sp.invoiceDate ?? ""} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="vatPct">VAT % (blank: the rate in force)</Label>
                <Input id="vatPct" name="vatPct" inputMode="decimal" defaultValue={sp.vatPct ?? ""} />
              </div>
              <div>
                <Label htmlFor="whtPct">WHT % (blank: the rate in force)</Label>
                <Input id="whtPct" name="whtPct" inputMode="decimal" defaultValue={sp.whtPct ?? ""} />
              </div>
            </div>
            <div className="sm:col-span-2">
              <Button type="submit" variant="outline">
                Show the invoice
              </Button>
            </div>
          </form>
        )}
      </Section>
      {refusal && (
        <Section title="It cannot be made yet">
          <p className="text-sm" role="alert">
            {refusal}
          </p>
        </Section>
      )}
      {plan && (
        <Section title={`${plan.clientName}: ${plan.monthLabel}`} flush>
          <Table>
            <THead>
              <TR>
                <TH>Charge</TH>
                <TH className="text-right">Heads</TH>
                <TH className="text-right">Rate</TH>
                <TH className="text-right">Amount</TH>
              </TR>
            </THead>
            <TBody>
              {plan.lines.map((l) => (
                <TR key={l.sortOrder}>
                  <TD>{l.description}</TD>
                  <TD className="text-right">{l.headcount}</TD>
                  <TD className="text-right">{naira(l.rate)}</TD>
                  <TD className="text-right">{naira(l.amount)}</TD>
                </TR>
              ))}
              <TR>
                <TD colSpan={3} className="text-right text-muted-foreground">
                  Invoice value (direct {naira(plan.totalDirectCharge)}, indirect {naira(plan.totalIndirectCharge)})
                </TD>
                <TD className="text-right">{naira(plan.subtotal)}</TD>
              </TR>
              <TR>
                <TD colSpan={3} className="text-right text-muted-foreground">
                  VAT {plan.vatPct}% on the indirect charge
                </TD>
                <TD className="text-right">{naira(plan.vatAmount)}</TD>
              </TR>
              <TR>
                <TD colSpan={3} className="text-right font-medium">
                  Balance due
                </TD>
                <TD className="text-right font-medium">{naira(plan.totalAmount)}</TD>
              </TR>
            </TBody>
          </Table>
          <div className="flex flex-wrap items-center gap-3 p-4 text-sm">
            <span className="text-muted-foreground">
              Invoice date {fmtDate(plan.invoiceDate)}, due {fmtDate(plan.dueDate)}. Worked out from payroll period {plan.periodName}.
            </span>
            <ActionButton action={createAttendanceInvoiceAction.bind(null, input)} confirm={`Make this invoice for ${naira(plan.totalAmount)}?`} variant="success">
              {approvalRequired ? "Save as a draft" : "Make and post"}
            </ActionButton>
          </div>
        </Section>
      )}
    </>
  );
}
