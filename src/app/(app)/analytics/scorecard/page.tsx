import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import type { ChangeStatus } from "@/lib/hr-metrics";
import type { TargetStatus } from "@/lib/recruitment-metrics";
import { naira } from "@/lib/money";
import { fmtDate } from "@/lib/dates";
import { SCORECARD_DEFINITIONS, figureText, rowStatusText, type ScorecardRow, type ScorecardUnit } from "@/lib/scorecard";
import { frozenMonths, scorecard } from "@/server/services/scorecard";
import { freezeScorecardAction } from "@/app/actions/analytics-alerts";
import { todayUtc } from "@/server/services/hr-policy";
import { ActionButton } from "@/components/action-button";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { FilterBar, FilterField, PageHeader, Section } from "@/components/page";

/** A figure as the page shows it (naira with the naira sign; the downloads print NGN). */
const show = (unit: ScorecardUnit, v: number | null) => (v === null ? "—" : unit === "naira" ? naira(v) : unit === "days" ? `${v} days` : figureText(unit, v));

const CHANGE_TEXT: Record<ChangeStatus, { text: string; tone: "green" | "red" | "gray" | "blue" }> = {
  BETTER: { text: "Better", tone: "green" },
  WORSE: { text: "Worse", tone: "red" },
  UNCHANGED: { text: "Unchanged", tone: "gray" },
  CHANGED: { text: "Changed", tone: "blue" },
  UNKNOWN: { text: "No comparison", tone: "gray" },
};
const TARGET_TONE: Record<TargetStatus, "green" | "red" | "gray"> = { MEETS: "green", MISSES: "red", NO_TARGET: "gray", UNKNOWN: "gray" };

export default async function ScorecardPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("analytics.view");
  const sp = await searchParams;
  const view = await scorecard(ctx, sp.month || undefined);
  const months = await frozenMonths(ctx);
  const canFreeze = can(ctx.role, "hr.investment.manage");
  const ended = view.month < todayUtc().toISOString().slice(0, 7);
  const q = `month=${view.month}`;
  const areas = [...new Set(view.rows.map((r) => r.area))];
  const rowsOf = (area: string): ScorecardRow[] => view.rows.filter((r) => r.area === area);
  const misses = view.rows.filter((r) => r.targetStatus === "MISSES").length;
  return (
    <>
      <PageHeader
        title="HR scorecard"
        description={`Ten headline figures on one page for ${view.month}: people, cost and revenue, recruitment, productivity, HR investment and engagement, each with the previous month, its target and whether it is met. Every figure is read from the Analytics page that owns it. The figures describe what happened; they are no proof of what caused it. Company-wide only: no person is named.`}
      />
      <FilterBar>
        <FilterField label="Month">
          <Input type="month" name="month" defaultValue={view.month} />
        </FilterField>
      </FilterBar>

      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="space-y-1 text-sm">
          {view.frozen ? (
            <>
              <Badge tone="blue">Frozen</Badge> <span>Frozen on {fmtDate(view.frozen.at)} by {view.frozen.by}. These figures are kept exactly as they were and do not change.</span>
            </>
          ) : (
            <>
              <Badge tone="gray">Live</Badge> <span>Worked out now from the records; a later correction can change them.</span>
            </>
          )}
          <p className="text-muted-foreground">
            {misses === 0 ? "No figure misses its target." : `${misses} figure${misses === 1 ? "" : "s"} miss${misses === 1 ? "es" : ""} the target.`} <a className="underline" href={`/analytics/alerts?${q}`}>Open the alerts</a>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a className={buttonVariants({ variant: "outline" })} href={`/api/reports/analytics-scorecard?${q}&format=pdf`}>
            PDF
          </a>
          <a className={buttonVariants({ variant: "outline" })} href={`/api/reports/analytics-scorecard?${q}&format=xlsx`}>
            Excel
          </a>
          <a className={buttonVariants({ variant: "outline" })} href={`/api/reports/analytics-scorecard?${q}`}>
            CSV
          </a>
          {canFreeze && !view.frozen && ended && (
            <ActionButton action={freezeScorecardAction.bind(null, view.month)} confirm={`Freeze ${view.month}? The figures are kept exactly as they are now and can never be changed or unfrozen.`} variant="outline">
              Freeze this month
            </ActionButton>
          )}
        </div>
      </Card>

      <Table>
        <THead>
          <TR>
            <TH>Figure</TH>
            <TH className="text-right">{view.month}</TH>
            <TH className="text-right">{view.previousMonth}</TH>
            <TH>Against the previous month</TH>
            <TH className="text-right">Target</TH>
            <TH>Against the target</TH>
          </TR>
        </THead>
        <TBody>
          {areas.flatMap((area) => [
            <TR key={`h-${area}`}>
              <TD colSpan={6} className="bg-muted/40 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {area}
              </TD>
            </TR>,
            ...rowsOf(area).map((r) => {
              const ch = CHANGE_TEXT[r.change];
              return (
                <TR key={r.id}>
                  <TD>
                    <div className="font-medium">{r.name}</div>
                    {r.notAvailable && <div className="text-xs text-amber-800">{r.notAvailable}</div>}
                  </TD>
                  <TD className="text-right text-base font-semibold tabular-nums">{r.restricted ? "Restricted" : show(r.unit, r.value)}</TD>
                  <TD className="text-right tabular-nums text-muted-foreground">{show(r.unit, r.previous)}</TD>
                  <TD>
                    <Badge tone={ch.tone}>{ch.text}</Badge>
                  </TD>
                  <TD className="text-right tabular-nums">{show(r.unit, r.target)}</TD>
                  <TD>
                    <Badge tone={r.restricted ? "gray" : TARGET_TONE[r.targetStatus]}>{r.restricted ? "Restricted" : rowStatusText(r)}</Badge>
                  </TD>
                </TR>
              );
            }),
          ])}
        </TBody>
      </Table>

      <Section title="Where each figure comes from" description="Open the page named for the written definition of the figure, what it is counted over and what makes it unreliable.">
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {SCORECARD_DEFINITIONS.map((d) => (
            <li key={d.id}>
              <span className="font-medium">{d.name}:</span> <span className="text-muted-foreground">{d.source}</span>
              {d.targetable ? "" : d.id === "engagement" ? " (no target)" : " (cannot have a target)"}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Frozen months" description="A month frozen by someone with the HR investment right is kept exactly as it was. There is no automatic freezing, and a frozen month cannot be edited or unfrozen.">
        {months.length === 0 ? (
          <p className="text-sm text-muted-foreground">No month has been frozen.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {months.map((m) => (
              <li key={m.month}>
                <a className="underline" href={`/analytics/scorecard?month=${m.month}`}>
                  {m.month}
                </a>{" "}
                <span className="text-muted-foreground">
                  frozen on {fmtDate(m.at)} by {m.by}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
