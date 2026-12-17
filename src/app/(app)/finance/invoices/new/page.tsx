import { requirePage } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { invoiceApprovalRequired } from "@/server/services/billing";
import { options } from "@/server/options";
import { iso } from "@/lib/dates";
import { PageHeader, Section } from "@/components/page";
import { ManualInvoiceForm } from "./manual-invoice-form";

export default async function NewManualInvoicePage() {
  const ctx = await requirePage("payment.manage");
  const [o, approvalRequired] = await Promise.all([options(ctx), invoiceApprovalRequired(db, ctx.orgId)]);
  const today = iso(new Date());
  return (
    <>
      <PageHeader
        title="New manual invoice"
        crumbs={[{ href: "/finance/invoices", label: "Billing & receivables" }]}
        description={
          approvalRequired
            ? "For a charge that is not a payroll run, such as a recruitment fee. It is saved as a draft; someone else has to approve it before it is numbered and posted."
            : "For a charge that is not a payroll run, such as a recruitment fee. Your company does not require approval, so it is numbered and posted as soon as you save it."
        }
      />
      <Section title="Invoice">
        <ManualInvoiceForm contracts={o.contracts} today={today} approvalRequired={approvalRequired} />
      </Section>
    </>
  );
}
