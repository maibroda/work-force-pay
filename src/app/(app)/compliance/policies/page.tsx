import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { fmtDate } from "@/lib/dates";
import { listPolicyRegister } from "@/server/services/policy-register";
import { PageHeader, Section } from "@/components/page";
import { StatusBadge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

export default async function PolicyRegisterPage() {
  const ctx = await requirePage("policy.view");
  const reg = await listPolicyRegister(ctx);
  return (
    <>
      <PageHeader
        title="Payroll policy register"
        description="Each policy, how it is set up in this company today, and the state of its legal or payroll-tax review. 'Set up' and 'legally reviewed' are different things: a setting is never shown as approved because it is switched on."
      />
      <Section title="P1 to P7" flush>
        <Table>
          <THead>
            <TR>
              <TH>Ref</TH>
              <TH>Policy</TH>
              <TH>Set up today</TH>
              <TH>Review</TH>
              <TH>Reviewer</TH>
              <TH>Reviewed on</TH>
            </TR>
          </THead>
          <TBody>
            {reg.policies.map((p) => (
              <TR key={p.ref}>
                <TD className="font-medium">{p.ref}</TD>
                <TD>
                  <Link className="text-primary underline" href={`/compliance/policies/${p.ref}`}>
                    {p.name}
                  </Link>
                  <div className="text-xs text-muted-foreground">{p.category}</div>
                </TD>
                <TD className="text-xs">
                  {p.configuration.map((c) => (
                    <div key={c.label}>
                      <span className="text-muted-foreground">{c.label}:</span> {c.value}
                    </div>
                  ))}
                </TD>
                <TD>
                  <StatusBadge status={p.status} />
                </TD>
                <TD className="text-xs">{p.latestReview?.reviewerName ? `${p.latestReview.reviewerName}, ${p.latestReview.reviewerFirm}` : "—"}</TD>
                <TD className="text-xs">{p.latestReview?.reviewedOn ? fmtDate(p.latestReview.reviewedOn) : "—"}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Section>
    </>
  );
}
