import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listPolicyRegister } from "@/server/services/policy-register";
import { PageHeader, Section, Stat, StatGrid } from "@/components/page";
import { StatusBadge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

const count = (rows: Array<{ status: string }>, s: string) => rows.filter((r) => r.status === s).length;

export default async function ComplianceOverviewPage() {
  const ctx = await requirePage("policy.view");
  const reg = await listPolicyRegister(ctx);
  const rows = reg.policies;
  return (
    <>
      <PageHeader
        title="Compliance overview"
        description="The seven payroll policies awaiting legal and payroll-tax review, and where each review stands. These are company policies the founder approved: none of them has been confirmed in law until an adviser's review says so."
      />
      {reg.company.isDemo && (
        <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          This is a <b>demonstration company</b>. Nothing recorded for a demonstration company can authorise a policy in a real company.
        </p>
      )}
      <StatGrid cols={5}>
        <Stat label="Policies" value={rows.length} />
        <Stat label="Outstanding" value={count(rows, "OUTSTANDING")} tone={count(rows, "OUTSTANDING") ? "amber" : undefined} />
        <Stat label="Approved as built" value={count(rows, "APPROVED_AS_BUILT")} />
        <Stat label="Approved with amendments" value={count(rows, "APPROVED_WITH_AMENDMENTS")} />
        <Stat label="In conflict" value={count(rows, "CONFLICT")} tone={count(rows, "CONFLICT") ? "red" : undefined} />
      </StatGrid>
      <Section title="What this register does, and does not, do yet" description="Be careful how you read it.">
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>Every policy is <b>OUTSTANDING</b> until a person the founder has authorised records the adviser&apos;s review, with evidence. The software never fills in a reviewer, a date, an outcome or any wording of its own.</li>
          <li>Recording a review <b>does not yet stop a setting being switched on</b>. That control, the production activation gate, is the next piece. Until it exists, the screens and the review register are the control.</li>
          <li>A policy being set up in the software, and a policy being approved in law, are different things. This register shows both and never treats one as the other.</li>
          {!reg.owner.sameCompany && <li>Reviews for this company are kept in the bureau&apos;s register.</li>}
        </ul>
      </Section>
      <Section title="The seven policies" flush>
        <Table>
          <THead>
            <TR>
              <TH>Ref</TH>
              <TH>Policy</TH>
              <TH>Review status</TH>
              <TH>Reviewed on</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((p) => (
              <TR key={p.ref}>
                <TD className="font-medium">{p.ref}</TD>
                <TD>
                  <Link className="text-primary underline" href={`/compliance/policies/${p.ref}`}>
                    {p.name}
                  </Link>
                </TD>
                <TD>
                  <StatusBadge status={p.status} />
                </TD>
                <TD className="text-sm">{p.latestReview?.reviewedOn ? p.latestReview.reviewedOn.toISOString().slice(0, 10) : "—"}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Section>
    </>
  );
}
