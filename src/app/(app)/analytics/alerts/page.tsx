import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { naira } from "@/lib/money";
import { fmtDate } from "@/lib/dates";
import { ALERT_STATUS_LABELS, alertTransitionAllowed, figureText, type AlertStatus, type ScorecardUnit } from "@/lib/scorecard";
import { alertOwnerOptions, listAlerts } from "@/server/services/analytics-alerts";
import { checkAlertsAction, reopenAlertAction, updateAlertAction } from "@/app/actions/analytics-alerts";
import { defaultMonth } from "@/lib/hr-metrics";
import { todayUtc } from "@/server/services/hr-policy";
import { ActionButton } from "@/components/action-button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { SmartForm } from "@/components/smart-form";
import { Empty, FilterBar, FilterField, PageHeader, Section } from "@/components/page";

const show = (unit: ScorecardUnit, v: number) => (unit === "naira" ? naira(v) : unit === "days" ? `${v} days` : figureText(unit, v));
const TONE: Record<AlertStatus, "red" | "blue" | "green" | "gray"> = { OPEN: "red", IN_PROGRESS: "blue", RESOLVED: "green", DISMISSED: "gray" };

export default async function AlertsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("analytics.view");
  const sp = await searchParams;
  const manage = can(ctx.role, "metric.target.manage");
  const alerts = await listAlerts(ctx, { month: sp.month || undefined });
  const owners = manage ? await alertOwnerOptions(ctx) : [];
  const checkMonth = sp.month || defaultMonth(todayUtc());
  const open = alerts.filter((a) => a.status === "OPEN" || a.status === "IN_PROGRESS").length;
  return (
    <>
      <PageHeader
        title="HR alerts"
        description="An alert is raised when a month's figure misses its target. A figure with no target never raises one. Each alert can be given an owner, a due day and a status with a note. They go in a monthly email to the HR administrators, which names the figure and its target and never a person. Company-wide only."
      />
      <FilterBar>
        <FilterField label="Month (leave empty for all)">
          <Input type="month" name="month" defaultValue={sp.month ?? ""} />
        </FilterField>
      </FilterBar>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {alerts.length === 0 ? "No alert raised." : `${alerts.length} alert${alerts.length === 1 ? "" : "s"}, ${open} still open or in progress.`}
        </p>
        {manage && (
          <ActionButton action={checkAlertsAction.bind(null, checkMonth)} confirm={`Check the figures for ${checkMonth} against their targets and raise any missing alert?`} variant="outline">
            Check {checkMonth} now
          </ActionButton>
        )}
      </div>

      <Section title="Alerts" description="The figure and target are those of the day the alert was raised; they do not change if records are corrected later. Resolving or dismissing needs a note.">
        {alerts.length === 0 ? (
          <Empty>No figure has missed its target, or the month has not been checked yet. The check runs once a month; you can also run it above.</Empty>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Month</TH>
                <TH>Figure</TH>
                <TH className="text-right">Figure</TH>
                <TH className="text-right">Target</TH>
                <TH>Status</TH>
                <TH>Owner</TH>
                <TH>Due</TH>
                <TH>Note</TH>
                {manage && <TH />}
              </TR>
            </THead>
            <TBody>
              {alerts.map((a) => (
                <TR key={a.id}>
                  <TD className="tabular-nums">{a.month}</TD>
                  <TD className="font-medium">{a.name}</TD>
                  <TD className="text-right tabular-nums">{show(a.unit, a.value)}</TD>
                  <TD className="text-right tabular-nums">{show(a.unit, a.target)}</TD>
                  <TD className="space-y-1">
                    <Badge tone={TONE[a.status]}>{ALERT_STATUS_LABELS[a.status]}</Badge>
                    {a.overdue && (
                      <div>
                        <Badge tone="red">Overdue</Badge>
                      </div>
                    )}
                  </TD>
                  <TD>{a.ownerName ?? <span className="text-xs text-muted-foreground">No owner</span>}</TD>
                  <TD>{a.dueOn ? fmtDate(a.dueOn) : "—"}</TD>
                  <TD className="max-w-xs text-xs text-muted-foreground">{a.note ?? ""}</TD>
                  {manage && (
                    <TD className="min-w-64">
                      {a.status === "RESOLVED" || a.status === "DISMISSED" ? (
                        <ActionButton action={reopenAlertAction.bind(null, a.id)} confirm="Reopen this alert?" variant="outline">
                          Reopen
                        </ActionButton>
                      ) : (
                        <details>
                          <summary className="cursor-pointer text-sm underline">Follow up</summary>
                          <div className="mt-2">
                            <SmartForm
                              columns={1}
                              submitLabel="Save"
                              resetOnSuccess={false}
                              action={updateAlertAction.bind(null, a.id)}
                              fields={[
                                {
                                  name: "status",
                                  label: "Status",
                                  type: "select",
                                  defaultValue: a.status,
                                  options: (["OPEN", "IN_PROGRESS", "RESOLVED", "DISMISSED"] as AlertStatus[]).filter((s) => s === a.status || alertTransitionAllowed(a.status, s)).map((s) => ({ value: s, label: ALERT_STATUS_LABELS[s] })),
                                },
                                { name: "ownerUserId", label: "Owner", type: "select", defaultValue: a.ownerUserId ?? "", options: [{ value: "", label: "Keep as it is" }, ...owners] },
                                { name: "dueOn", label: "Due day", type: "date", defaultValue: a.dueOn ?? "" },
                                { name: "note", label: "Note (at most 300 characters; needed to resolve or dismiss)", type: "textarea", defaultValue: a.note ?? "" },
                              ]}
                            />
                          </div>
                        </details>
                      )}
                    </TD>
                  )}
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Section>
    </>
  );
}
