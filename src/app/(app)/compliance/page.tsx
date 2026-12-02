import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { parseDashboardFilters } from "@/lib/compliance-dashboard";
import { OUTCOMES, OUTCOME_LABELS, VALUES_STATE_LABELS } from "@/lib/compliance-labels";
import { complianceDashboard } from "@/server/services/compliance-dashboard";
import { buttonVariants } from "@/components/ui/button";
import { Empty, FilterBar, FilterField, PageHeader, Section, Stat, StatGrid } from "@/components/page";
import { StatusBadge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

const REPORTS = [
  { href: "policy-register", label: "Payroll policy register" },
  { href: "policy-reviews", label: "Review history" },
  { href: "policy-activations", label: "Activation log" },
  { href: "policy-findings", label: "Payroll findings" },
];

export default async function ComplianceDashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("policy.view");
  const sp = await searchParams;
  const filters = parseDashboardFilters(sp);
  const d = await complianceDashboard(ctx, filters);
  const s = d.summary;
  const filtered = Object.keys(filters).length > 0;
  return (
    <>
      <PageHeader
        title="Compliance dashboard"
        description="The seven payroll policies, the status of the latest legal review recorded for each, how the company's settings compare with the values that review approved, and the payroll findings still open. These are company policies the founder approved: none of them has been confirmed in law until an adviser's review says so."
        actions={
          d.canGeneratePack ? (
            <>
              <a className={buttonVariants({ variant: "outline" })} href="/api/compliance/adviser-pack?format=pdf">
                Adviser pack (PDF)
              </a>
              <a className={buttonVariants({ variant: "outline" })} href="/api/compliance/adviser-pack?format=xlsx">
                Adviser pack (Excel)
              </a>
            </>
          ) : undefined
        }
      />
      <FilterBar>
        <FilterField label="Review status">
          <Select name="status" defaultValue={filters.status ?? ""}>
            <option value="">Any</option>
            {OUTCOMES.map((o) => (
              <option key={o} value={o}>
                {OUTCOME_LABELS[o]}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Category">
          <Select name="category" defaultValue={filters.category ?? ""}>
            <option value="">Any</option>
            {d.categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Latest review from">
          <Input type="date" name="from" defaultValue={filters.from ?? ""} />
        </FilterField>
        <FilterField label="to">
          <Input type="date" name="to" defaultValue={filters.to ?? ""} />
        </FilterField>
      </FilterBar>
      <StatGrid cols={4}>
        <Stat label={filtered ? "Policies shown" : "Policies"} value={s.total} />
        <Stat label="Outstanding" value={s.byStatus.OUTSTANDING} tone={s.byStatus.OUTSTANDING ? "amber" : undefined} />
        <Stat label="Approved as built" value={s.byStatus.APPROVED_AS_BUILT} />
        <Stat label="Approved with amendments" value={s.byStatus.APPROVED_WITH_AMENDMENTS} />
        <Stat label="In conflict" value={s.byStatus.CONFLICT} tone={s.byStatus.CONFLICT ? "red" : undefined} />
        <Stat label="Settings differ from approved values" value={s.differing} tone={s.differing ? "red" : undefined} sub={s.valuesMissing ? `${s.valuesMissing} with no approved values yet` : undefined} />
        <Stat label="Activation requests waiting" value={d.openRequests} tone={d.openRequests ? "amber" : undefined} />
        <Stat label="Open payroll findings" value={s.openFindings} tone={s.openFindings ? "red" : undefined} />
      </StatGrid>
      <Section title={filtered ? "The policies that match" : "The seven policies"} flush>
        <Table>
          <THead>
            <TR>
              <TH>Ref</TH>
              <TH>Policy</TH>
              <TH>Category</TH>
              <TH>Review status</TH>
              <TH>Reviewed on</TH>
              <TH>Settings against approved values</TH>
              <TH className="text-right">Open findings</TH>
            </TR>
          </THead>
          <TBody>
            {d.policies.map((p) => (
              <TR key={p.ref}>
                <TD className="font-medium">{p.ref}</TD>
                <TD>
                  <Link className="text-primary underline" href={`/compliance/policies/${p.ref}`}>
                    {p.name}
                  </Link>
                </TD>
                <TD className="text-sm">{p.category}</TD>
                <TD>
                  <StatusBadge status={p.status} />
                </TD>
                <TD className="text-sm">{p.reviewedOn ?? "—"}</TD>
                <TD className={`text-xs ${p.valuesState === "DIFFERENT" ? "font-medium text-red-700" : ""}`}>{VALUES_STATE_LABELS[p.valuesState] ?? p.valuesState}</TD>
                <TD className="text-right text-sm">{p.openFindings}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
        {!d.policies.length && <Empty>No policy matches these filters.</Empty>}
      </Section>
      <Section title="Reports" description="The same facts as reports, to print or download (CSV or Excel). They sit under Reports.">
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {REPORTS.map((r) => (
            <li key={r.href}>
              <Link className="text-primary underline" href={`/reports/${r.href}`}>
                {r.label}
              </Link>
            </li>
          ))}
        </ul>
        {d.canGeneratePack && <p className="mt-2 text-xs text-muted-foreground">The adviser pack holds company-level policy records only: no employee data. Every download is recorded with who and when.</p>}
      </Section>
      <Section title="What this register does, and does not, do" description="Be careful how you read it.">
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>
            Every policy is <b>OUTSTANDING</b> until a person the founder has authorised records the adviser&apos;s review, with evidence. The software never fills in a reviewer, a date, an outcome or any wording of its own.
          </li>
          <li>
            In a <b>production company</b>, hourly pay and the recovery of overpaid holiday pay can be switched on only through an{" "}
            <Link className="text-primary underline" href="/compliance/activation">
              activation request
            </Link>{" "}
            that a second, granted person approves, and only while the reviews they depend on are recorded as <b>approved as built</b> with matching values. In any other company, and for every other setting, a review being recorded <b>does not stop anything being switched on</b>.
          </li>
          <li>A policy being set up in the software, and a policy being approved in law, are different things. This register shows both and never treats one as the other.</li>
          {d.registerKept === "its bureau" && <li>Reviews for this company are kept in the bureau&apos;s register.</li>}
        </ul>
      </Section>
    </>
  );
}
