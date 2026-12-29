import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { listPensionRules, listTaxRules } from "@/server/services/statutory";
import { fmtDate } from "@/lib/dates";
import { naira, num } from "@/lib/money";
import { FormPanel, PageHeader, Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { createPensionRuleAction } from "@/app/actions/payroll";
import { ReviewBadge } from "@/components/review-badge";
import { ruleReviewStatuses } from "@/server/services/statutory-verification";
import { TaxRuleForm } from "./tax-rule-form";
import { nearestVersion, startParam } from "@/lib/payroll/setup-readiness";

export default async function StatutoryPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("payroll.view");
  const [tax, pension] = await Promise.all([listTaxRules(ctx), listPensionRules(ctx)]);
  const manage = can(ctx.role, "settings.manage");
  const review = new Map((await ruleReviewStatuses(ctx)).map((s) => [s.id, s]));
  const sp = await searchParams;
  const start = startParam(sp.start);
  const end = startParam(sp.end);
  const at = start ? new Date(`${start}T00:00:00Z`) : null;
  // coming from the Payroll setup card: start the new version's values from the version nearest the gap
  const current = (at ? nearestVersion(tax, at) : null) ?? tax.find((t) => !t.effectiveTo) ?? tax[0];
  const nearestPension = (at ? nearestVersion(pension, at) : null) ?? null;
  return (
    <>
      <PageHeader
        title="Statutory rules"
        description="PAYE and pension rules are versioned data. A change creates a new version and end-dates the old one; historic payroll keeps the version it used."
      />
      <p className="mb-3 text-sm">
        <Link className="text-primary underline" href="/settings/statutory/starter-pack">Nigeria 2026 starter pack</Link>: draft, unverified figures with their sources, to check and activate one by one.
      </p>
      {tax.length === 0 && (
        <p className="mb-3 rounded border px-3 py-2 text-sm">
          No PAYE rule has been set up for this company. <Link className="underline" href="/settings/statutory/setup-paye">Set up PAYE</Link>.
        </p>
      )}
      <Section title="PAYE rule versions" flush>
        <Table>
          <THead>
            <TR>
              <TH>Code</TH>
              <TH>Name</TH>
              <TH>Version</TH>
              <TH>Effective</TH>
              <TH>Bands</TH>
              <TH>Reliefs</TH>
              <TH>PAYE filing</TH>
              <TH>Review</TH>
            </TR>
          </THead>
          <TBody>
            {tax.map((t) => (
              <TR key={t.id}>
                <TD className="font-mono text-xs">{t.code}</TD>
                <TD>{t.name}</TD>
                <TD>{t.version}</TD>
                <TD>
                  {fmtDate(t.effectiveFrom)} →{" "}
                  {t.effectiveTo ? fmtDate(t.effectiveTo) : <Badge tone="green">current</Badge>}
                </TD>
                <TD className="whitespace-normal text-xs">
                  {t.bands
                    .map(
                      (b) =>
                        `${num(b.rate)}% ${naira(b.lowerBound)}–${b.upperBound ? naira(b.upperBound) : "∞"}`,
                    )
                    .join(" · ")}
                </TD>
                <TD className="whitespace-normal text-xs">
                  {t.reliefs
                    .filter((r) => r.active)
                    .map((r) => r.name)
                    .join("; ")}
                </TD>
                <TD className="whitespace-normal text-xs">
                  {t.payeDueDay === null && t.annualReturnMonth === null && t.latePenaltyPct === null ? (
                    <span className="text-muted-foreground">not set</span>
                  ) : (
                    [
                      t.payeDueDay !== null ? `PAYE due day ${t.payeDueDay} of the next month` : null,
                      t.annualReturnMonth !== null ? `annual return ${t.annualReturnDay}/${t.annualReturnMonth}` : null,
                      t.latePenaltyPct !== null ? `late penalty ${num(t.latePenaltyPct)}%` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  )}
                </TD>
                <TD>
                  <ReviewBadge status={review.get(t.id)} />
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Section>
      {manage && current && (
        <FormPanel title="Create new PAYE rule version">
          <TaxRuleForm
            start={start}
            end={end}
            current={{
              code: current.code,
              name: current.name,
              payeDueDay: current.payeDueDay,
              annualReturnMonth: current.annualReturnMonth,
              annualReturnDay: current.annualReturnDay,
              latePenaltyPct: current.latePenaltyPct === null ? null : num(current.latePenaltyPct),
              bands: current.bands
                .map(
                  (b) =>
                    `${num(b.lowerBound)},${b.upperBound === null ? "" : num(b.upperBound)},${num(b.rate)}`,
                )
                .join("\n"),
              reliefs: current.reliefs
                .filter((r) => r.active)
                .map((r) => ({
                  code: r.code,
                  name: r.name,
                  type: r.type,
                  rate: r.rate === null ? null : num(r.rate),
                  amount: r.amount === null ? null : num(r.amount),
                  cap: r.cap === null ? null : num(r.cap),
                })),
              exemptions: current.exemptions.map((x) => ({
                code: x.code,
                description: x.description,
                annualGrossCeiling: num(x.annualGrossCeiling),
              })),
            }}
          />
        </FormPanel>
      )}
      <Section title="Pension rule versions" flush>
        <Table>
          <THead>
            <TR>
              <TH>Version</TH>
              <TH className="text-right">Employee</TH>
              <TH className="text-right">Employer</TH>
              <TH>Pensionable components</TH>
              <TH>Effective</TH>
              <TH>Review</TH>
            </TR>
          </THead>
          <TBody>
            {pension.map((p) => (
              <TR key={p.id}>
                <TD>{p.version}</TD>
                <TD className="text-right">{num(p.employeeRate)}%</TD>
                <TD className="text-right">{num(p.employerRate)}%</TD>
                <TD>{p.pensionableCodes.join(" + ")}</TD>
                <TD>
                  {fmtDate(p.effectiveFrom)} →{" "}
                  {p.effectiveTo ? fmtDate(p.effectiveTo) : <Badge tone="green">current</Badge>}
                </TD>
                <TD>
                  <ReviewBadge status={review.get(p.id)} />
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Section>
      {manage && (
        <FormPanel title="Create new pension rule version">
          <SmartForm
            columns={3}
            fields={[
              { name: "version", label: "Version label", required: true },
              {
                name: "employeeRate",
                label: "Employee rate %",
                type: "number",
                required: true,
                defaultValue: nearestPension ? num(nearestPension.employeeRate) : 8,
              },
              {
                name: "employerRate",
                label: "Employer rate %",
                type: "number",
                required: true,
                defaultValue: nearestPension ? num(nearestPension.employerRate) : 10,
              },
              {
                name: "pensionableCodes",
                label: "Pensionable component codes (comma separated)",
                required: true,
                defaultValue: nearestPension ? nearestPension.pensionableCodes.join(",") : "BASIC,HOUSING,TRANSPORT",
                span: 2,
              },
              { name: "effectiveFrom", label: "Effective from", type: "date", required: true, defaultValue: start },
              { name: "effectiveTo", label: "Effective to (only to fill a gap in the dates; leave blank otherwise)", type: "date", defaultValue: end, help: "Filled in when you came from the Payroll setup card: the last day no version covers. A version with an end date changes no other version and cannot reach a payroll that is already approved or locked." },
            ]}
            action={createPensionRuleAction}
          />
          <p className="mt-2 text-xs text-muted-foreground">
            Note: the pensionable base uses each salary component&apos;s “Pensionable” flag; keep these codes
            aligned with your structures.
          </p>
        </FormPanel>
      )}
    </>
  );
}
