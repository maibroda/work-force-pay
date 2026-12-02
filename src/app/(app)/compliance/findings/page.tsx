import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { fmtDate } from "@/lib/dates";
import { FOLLOW_UPS, FOLLOW_UP_LABELS } from "@/lib/compliance-findings";
import { listComplianceFindings, listFindingAssignees } from "@/server/services/compliance-findings";
import { FormPanel, PageHeader, Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { Badge } from "@/components/ui/badge";
import { updateComplianceFindingAction } from "@/app/actions/compliance-findings";

const TONE = { OPEN: "red", IN_PROGRESS: "blue", WAITING_FOR_ADVICE: "amber", ACTION_TAKEN: "green" } as const;

export default async function ComplianceFindingsPage() {
  const ctx = await requirePage("policy.view");
  const manage = can(ctx.role, "policy.findings.manage");
  const [findings, people] = await Promise.all([listComplianceFindings(ctx), manage ? listFindingAssignees(ctx) : Promise.resolve([])]);
  return (
    <>
      <PageHeader
        title="Payroll compliance findings"
        description="When a payroll of a production company uses hourly pay or a recovery while the legal review of a policy it depends on is not recorded as approved, or a setting no longer matches the approved values, the payroll shows one finding for each policy. Each can be given an owner and a follow-up status. The status is for tracking only: it never clears a finding or lets the payroll go on. A finding clears when the payroll is calculated again and the policy is approved."
      />
      <Section title={`Findings on current payrolls (${findings.length})`}>
        {findings.length === 0 ? (
          <p className="text-sm text-muted-foreground">No payroll has a compliance finding. A payroll that pays no hourly pay and takes no recovery never has one.</p>
        ) : (
          <ul className="space-y-4">
            {findings.map((f) => (
              <li key={f.id} className="rounded-md border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Link className="font-medium text-primary underline" href={`/compliance/policies/${f.policyRef}`}>
                    {f.policyRef}
                  </Link>
                  <Badge tone="red">Blocking</Badge>
                  <Badge tone={TONE[f.followUp ?? "OPEN"]}>{FOLLOW_UP_LABELS[f.followUp ?? "OPEN"]}</Badge>
                  <Link className="text-xs text-primary underline" href={`/payroll/runs/${f.run.id}`}>
                    {f.run.period.name}, {f.run.type === "SUPPLEMENTARY" ? "supplementary" : "regular"} payroll ({f.run.status.toLowerCase().replace(/_/g, " ")})
                  </Link>
                </div>
                <p className="mt-2">{f.message}</p>
                {f.recommendedAction && (
                  <p className="mt-2">
                    <b>What to do:</b> {f.recommendedAction}
                  </p>
                )}
                <p className="mt-2 text-xs text-muted-foreground">
                  Owner: {f.assignedTo ?? "nobody yet"}
                  {f.followUpBy && f.followUpAt ? `. Last updated by ${f.followUpBy} on ${fmtDate(f.followUpAt)}` : ""}
                  {f.followUpNote ? `: ${f.followUpNote}` : ""}
                </p>
                {manage && (
                  <FormPanel title="Give an owner and update the follow-up">
                    <SmartForm
                      columns={2}
                      submitLabel="Save follow-up"
                      action={updateComplianceFindingAction.bind(null, f.id)}
                      fields={[
                        { name: "assignTo", label: "Owner", type: "select", options: [{ value: "", label: "Nobody" }, ...people.map((u) => ({ value: u.id, label: `${u.name} (${u.role.toLowerCase().replace(/_/g, " ")})` }))], defaultValue: f.assignedToUserId ?? "" },
                        { name: "followUp", label: "Follow-up status", type: "select", required: true, options: FOLLOW_UPS.map((s) => ({ value: s, label: FOLLOW_UP_LABELS[s] })), defaultValue: f.followUp ?? "OPEN" },
                        { name: "note", label: "Note (optional, up to 500 characters)", type: "textarea", span: 2, defaultValue: f.followUpNote ?? "" },
                      ]}
                    />
                  </FormPanel>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
