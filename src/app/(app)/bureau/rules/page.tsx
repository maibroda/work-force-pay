import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { inBureau, listReleases, releasableRules, RULE_KIND_LABELS } from "@/server/services/rule-library";
import { fmtDate } from "@/lib/dates";
import { Empty, PageHeader, Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { createMinimumWageRuleAction, proposeReleaseAction } from "@/app/actions/rule-library";
import { MINIMUM_WAGE_TITLE } from "@/lib/minimum-wage-view";

const TONE = { PROPOSED: "amber", VERIFIED: "blue", PUBLISHED: "green", WITHDRAWN: "gray" } as const;

export default async function RuleLibraryPage() {
  const ctx = await requirePage("bureau.view");
  if (!(await inBureau(ctx))) return <PageHeader title="Statutory rule library" description="This organization is not set up as a payroll bureau." />;
  const [releases, options] = await Promise.all([listReleases(ctx), can(ctx.role, "rules.manage") ? releasableRules(ctx) : Promise.resolve([])]);
  return (
    <>
      <PageHeader
        title="Statutory rule library"
        description="The bureau's own PAYE, pension, employer-contribution and minimum wage tables are the master set. A new version reaches clients only after one person from HR and one from Finance have verified it, and neither may be whoever proposed it. Clients cannot change these rules themselves. The NHF rate is signed here the same way, but never published."
      />

      {options.length > 0 && (
        <Section title="Put a rule version forward" description="Create the new version in the bureau's own tables first (Payroll → PAYE / Pension, Payroll rules for the NHF rate, or the minimum wage form below), then put it forward here with where the rate comes from.">
          <SmartForm
            columns={2}
            submitLabel="Propose for verification"
            action={proposeReleaseAction}
            fields={[
              { name: "rule", label: "Rule version", type: "select", required: true, options: options.map((o) => ({ value: `${o.kind}:${o.id}`, label: `${o.label} — from ${fmtDate(o.effectiveFrom)}` })) },
              { name: "source", label: "Source (law, gazette, circular)", required: true, placeholder: "e.g. Nigeria Tax Act 2025, s. 58; FIRS circular 2026/04" },
              { name: "jurisdiction", label: "Jurisdiction", required: true, placeholder: "e.g. Federal Republic of Nigeria" },
              { name: "category", label: "Employee category it applies to", required: true, placeholder: "e.g. All employees", help: "Recorded for the reviewers. It does not change who the rule is applied to." },
              { name: "summary", label: "What changed and why", type: "textarea", required: true, span: 2 },
            ]}
          />
        </Section>
      )}

      {can(ctx.role, "rules.manage") && (
        <Section
          title={`Enter a version of the ${MINIMUM_WAGE_TITLE.toLowerCase()}`}
          description="This is the pay floor, not the PAYE low-earner exemption. A new version ends the open one the day before it starts. Nothing reaches a client until HR and Finance have both signed it, and it cannot be signed until the adviser has confirmed which pay components count. The amounts below are whatever you type: nothing is filled in for you."
        >
          <SmartForm
            columns={2}
            submitLabel="Save the version"
            action={createMinimumWageRuleAction}
            fields={[
              { name: "version", label: "Version label", required: true, placeholder: "e.g. 2024.1" },
              { name: "effectiveFrom", label: "Applies from", type: "date", required: true },
              { name: "monthlyAmount", label: "National monthly amount (₦)", required: true, placeholder: "e.g. 70000 or 70,000.00", help: "In naira, with at most two decimal places." },
              { name: "jurisdiction", label: "Jurisdiction", placeholder: "Federal Republic of Nigeria", help: "Left blank, it is the Federal Republic of Nigeria." },
              { name: "stateAmounts", label: "A different monthly amount for a state (one per line)", type: "textarea", span: 2, placeholder: "Lagos = 85000", help: "The state of the site where the person works decides which amount applies. Leave empty if there are none." },
              { name: "countedComponents", label: "Pay components that count towards the floor", placeholder: "e.g. BASIC, HOUSING", help: "Codes separated by commas. Empty means the whole gross counts." },
              { name: "categories", label: "Employee categories covered", placeholder: "e.g. SECURITY, CLEANING", help: "Empty means everyone." },
              { name: "componentsConfirmed", label: "The adviser has confirmed which pay components count (an empty list means the whole gross)", type: "checkbox", span: 2 },
              { name: "exemptionsNote", label: "Who is exempt, and why", type: "textarea", span: 2, help: "Part of what HR and Finance verify. At most 500 characters." },
            ]}
          />
        </Section>
      )}

      <Section title="Releases and change log" flush>
        <Table>
          <THead>
            <TR>
              <TH>Rule</TH>
              <TH>Effective from</TH>
              <TH>Status</TH>
              <TH>Proposed by</TH>
              <TH>HR</TH>
              <TH>Finance</TH>
              <TH className="text-right">Clients</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {releases.map((r) => (
              <TR key={r.id}>
                <TD>
                  <p className="font-medium">{r.label}</p>
                  <p className="text-xs text-muted-foreground">{RULE_KIND_LABELS[r.kind]}</p>
                </TD>
                <TD>{fmtDate(r.effectiveFrom)}</TD>
                <TD>
                  <Badge tone={TONE[r.status]}>{r.status.charAt(0) + r.status.slice(1).toLowerCase()}</Badge>
                </TD>
                <TD className="text-xs">
                  {r.proposedBy}
                  <br />
                  {fmtDate(r.createdAt)}
                </TD>
                {(["HR", "FINANCE"] as const).map((slot) => {
                  const v = r.verifications.find((x) => x.slot === slot);
                  return (
                    <TD key={slot} className="text-xs">
                      {v ? `${v.verifierName}, ${fmtDate(v.createdAt)}` : "—"}
                    </TD>
                  );
                })}
                <TD className="text-right">{r._count.publications}</TD>
                <TD>
                  <Link className="text-primary underline" href={`/bureau/rules/${r.id}`}>
                    Open
                  </Link>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
        {!releases.length && <Empty>No releases yet. Statutory rates a client uses today were copied from the bureau&apos;s tables when the client was onboarded.</Empty>}
      </Section>
    </>
  );
}
