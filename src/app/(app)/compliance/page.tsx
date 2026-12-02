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
          <li>
            In a <b>production company</b>, hourly pay and the recovery of overpaid holiday pay can be switched on only through an <Link className="text-primary underline" href="/compliance/activation">activation request</Link> that a second, granted person approves, and only while the reviews they depend on are recorded as <b>approved as built</b>. In any other company, and for every other setting, a review being recorded <b>does not stop anything being switched on</b>.
          </li>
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
              <TH>Configured values</TH>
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
                <TD className="text-xs">{p.valuesCheck.state === "NO_SETTINGS" ? "No setting" : p.valuesCheck.state === "MATCH" ? "Match the approved values" : p.valuesCheck.state === "DIFFERENT" ? <span className="font-medium text-red-700">Differ from the approved values</span> : "No approved values yet"}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Section>
    </>
  );
}
