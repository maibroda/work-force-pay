import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { listEmployerCostRules } from "@/server/services/statutory";
import { nearestVersion, startParam } from "@/lib/payroll/setup-readiness";
import { fmtDate } from "@/lib/dates";
import { num } from "@/lib/money";
import { FormPanel, PageHeader, Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { createEmployerCostRuleAction } from "@/app/actions/payroll";
import { ReviewBadge } from "@/components/review-badge";
import { ruleReviewStatuses } from "@/server/services/statutory-verification";

export default async function EmployerCostRulesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("payroll.view");
  const sp = await searchParams;
  const rules = await listEmployerCostRules(ctx);
  const review = new Map((await ruleReviewStatuses(ctx)).map((s) => [s.id, s]));
  const start = startParam(sp.start);
  const end = startParam(sp.end);
  const r = (start ? nearestVersion(rules, new Date(`${start}T00:00:00Z`)) : null) ?? rules[0];
  return (
    <>
      <PageHeader
        title="Employer cost rules"
        description="Employer add-on costs beyond employer pension — ITF, NSITF-ECA, insurance, uniform & kits, recruitment/training/vetting and annual leave reliever for GUARDING contracts; the same, minus uniform & kits and plus an outsourcing leave allowance (% of Basic), for OUTSOURCING contracts. Back-office (no-contract) pay is never charged these. Versioned and effective-dated."
      />
      <Section title="Versions" flush>
        <Table>
          <THead>
            <TR>
              <TH>Version</TH>
              <TH className="text-right">ITF</TH>
              <TH className="text-right">NSITF</TH>
              <TH className="text-right">NHF/Medical</TH>
              <TH className="text-right">Insurance</TH>
              <TH className="text-right">Uniform & Kits</TH>
              <TH className="text-right">Recruitment/Training</TH>
              <TH className="text-right">Leave Reliever</TH>
              <TH className="text-right">Outsourcing Leave Allow.</TH>
              <TH>Effective</TH>
              <TH>Review</TH>
            </TR>
          </THead>
          <TBody>
            {rules.map((x) => (
              <TR key={x.id}>
                <TD>{x.version}</TD>
                <TD className="text-right">{num(x.itfPct)}%</TD>
                <TD className="text-right">{num(x.nsitfPct)}%</TD>
                <TD className="text-right">{num(x.nhfMedicalPct)}%</TD>
                <TD className="text-right">{num(x.insurancePct)}%</TD>
                <TD className="text-right">{num(x.uniformKitsPct)}%</TD>
                <TD className="text-right">{num(x.recruitmentTrainingPct)}%</TD>
                <TD className="text-right">{num(x.leaveRelieverPct)}%</TD>
                <TD className="text-right">{num(x.outsourcingLeaveAllowancePct)}%</TD>
                <TD>
                  {fmtDate(x.effectiveFrom)} →{" "}
                  {x.effectiveTo ? fmtDate(x.effectiveTo) : <Badge tone="green">current</Badge>}
                </TD>
                <TD>
                  <ReviewBadge status={review.get(x.id)} />
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Section>
      {can(ctx.role, "settings.manage") && (
        <FormPanel title="Create new version">
          <SmartForm
            columns={3}
            fields={[
              { name: "version", label: "Version", required: true },
              {
                name: "itfPct",
                label: "ITF (% of gross salary)",
                type: "number",
                required: true,
                min: 0,
                max: 100,
                defaultValue: r ? num(r.itfPct) : undefined,
              },
              {
                name: "nsitfPct",
                label: "NSITF-ECA (% of gross salary)",
                type: "number",
                required: true,
                min: 0,
                max: 100,
                defaultValue: r ? num(r.nsitfPct) : undefined,
              },
              {
                name: "nhfMedicalPct",
                label: "NHF / Medical (% of gross salary)",
                type: "number",
                min: 0,
                max: 100,
                defaultValue: r ? num(r.nhfMedicalPct) : undefined,
                help: "0 = not provided.",
              },
              {
                name: "insurancePct",
                label: "Insurance (% of management fee less statutory)",
                type: "number",
                required: true,
                min: 0,
                max: 100,
                defaultValue: r ? num(r.insurancePct) : undefined,
              },
              {
                name: "uniformKitsPct",
                label: "Uniform & Kits (% of management fee less statutory)",
                type: "number",
                required: true,
                min: 0,
                max: 100,
                defaultValue: r ? num(r.uniformKitsPct) : undefined,
                help: "GUARDING contracts only.",
              },
              {
                name: "recruitmentTrainingPct",
                label: "Recruitment, Training & Vetting (% of management fee less statutory)",
                type: "number",
                required: true,
                min: 0,
                max: 100,
                defaultValue: r ? num(r.recruitmentTrainingPct) : undefined,
              },
              {
                name: "leaveRelieverPct",
                label: "Annual Leave Reliever (% of management fee less statutory)",
                type: "number",
                required: true,
                min: 0,
                max: 100,
                defaultValue: r ? num(r.leaveRelieverPct) : undefined,
              },
              {
                name: "outsourcingLeaveAllowancePct",
                label: "Outsourcing Leave Allowance (% of Basic)",
                type: "number",
                required: true,
                min: 0,
                max: 100,
                defaultValue: r ? num(r.outsourcingLeaveAllowancePct) : undefined,
                help: "OUTSOURCING contracts only.",
              },
              { name: "effectiveFrom", label: "Effective from", type: "date", required: true, defaultValue: start },
              { name: "effectiveTo", label: "Effective to (only to fill a gap in the dates; leave blank otherwise)", type: "date", defaultValue: end, help: "Filled in when you came from the Payroll setup card: the last day no version covers. A version with an end date changes no other version and cannot reach a payroll that is already approved or locked." },
            ]}
            action={createEmployerCostRuleAction}
          />
        </FormPanel>
      )}
    </>
  );
}
