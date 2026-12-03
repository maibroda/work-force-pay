import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { BENEFIT_CATEGORIES, BENEFIT_CATEGORY_LABELS, HR_INVESTMENT_REGISTRY, INITIATIVE_METRICS, type HrInvestmentCard } from "@/lib/hr-investment";
import { METRIC_REGISTRY, type ChangeStatus } from "@/lib/hr-metrics";
import type { TargetStatus } from "@/lib/recruitment-metrics";
import { naira } from "@/lib/money";
import { fmtDate } from "@/lib/dates";
import { hrInvestmentReport, listBenefitCosts } from "@/server/services/hr-investment";
import { addBenefitCostAction, cancelInitiativeAction, completeInitiativeAction, createInitiativeAction, voidBenefitCostAction } from "@/app/actions/hr-investment";
import { ActionButton } from "@/components/action-button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { AnalyticsDownloads } from "@/components/analytics-downloads";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { SmartForm } from "@/components/smart-form";
import { Empty, FilterBar, FilterField, PageHeader, Section } from "@/components/page";

type Unit = "naira" | "percent" | "days" | "count";
/** A figure as the page shows it. */
const show = (unit: Unit, v: number | null) => (v === null ? "—" : unit === "naira" ? naira(v) : unit === "percent" ? `${v}%` : unit === "days" ? `${v} days` : String(v));

/** What a change means. It says only better or worse than the previous month; spending and cost have no better direction, so they say only that they changed. */
const CHANGE_TEXT: Record<ChangeStatus, { text: string; tone: "green" | "red" | "gray" | "blue" }> = {
  BETTER: { text: "Better than the previous month", tone: "green" },
  WORSE: { text: "Worse than the previous month", tone: "red" },
  UNCHANGED: { text: "Unchanged from the previous month", tone: "gray" },
  CHANGED: { text: "Changed from the previous month", tone: "blue" },
  UNKNOWN: { text: "No comparison available", tone: "gray" },
};
const TARGET_TEXT: Record<TargetStatus, { text: string; tone: "green" | "red" | "gray" }> = {
  MEETS: { text: "Meets the target", tone: "green" },
  MISSES: { text: "Misses the target", tone: "red" },
  NO_TARGET: { text: "No target set", tone: "gray" },
  UNKNOWN: { text: "No figure to compare", tone: "gray" },
};

interface CardData {
  id: string;
  name: string;
  unit: Unit;
  value: number | null;
  previous: number | null;
  change: number | null;
  changePct: number | null;
  status: ChangeStatus;
  trend: Array<{ month: string; value: number | null }>;
  notAvailable: string | null;
  details: Array<{ label: string; value: string }>;
  quality: Array<{ level: "WARNING" | "INFO"; code: string; message: string }>;
}
interface Definition {
  formula: string;
  source: string;
  denominator: string;
  qualityRules: string[];
}

function signed(c: CardData) {
  if (c.change === null) return "—";
  const sign = c.change > 0 ? "+" : "";
  const amount = c.unit === "naira" ? naira(c.change) : c.unit === "percent" ? `${c.change} points` : String(c.change);
  return `${sign}${amount}${c.changePct === null ? "" : ` (${sign}${c.changePct}%)`}`;
}

function MetricCard_({ c, def }: { c: CardData; def: Definition }) {
  const ch = CHANGE_TEXT[c.status];
  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-semibold">{c.name}</h3>
        <Badge tone={ch.tone}>{ch.text}</Badge>
      </div>
      {c.value === null ? <p className="text-sm text-amber-800">{c.notAvailable}</p> : <p className="text-2xl font-semibold tabular-nums">{show(c.unit, c.value)}</p>}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Previous month</dt>
        <dd className="text-right tabular-nums">{show(c.unit, c.previous)}</dd>
        <dt className="text-muted-foreground">Change</dt>
        <dd className="text-right tabular-nums">{signed(c)}</dd>
        {c.details.map((x) => (
          <div key={x.label} className="col-span-2 grid grid-cols-subgrid">
            <dt className="text-muted-foreground">{x.label}</dt>
            <dd className="text-right tabular-nums">{x.value}</dd>
          </div>
        ))}
      </dl>
      <div>
        <p className="mb-1 text-xs font-medium text-muted-foreground">Last six months</p>
        <ol className="grid grid-cols-6 gap-1 text-center text-xs">
          {c.trend.map((t) => (
            <li key={t.month} className="rounded border px-1 py-1">
              <div className="text-muted-foreground">{t.month.slice(2)}</div>
              <div className="tabular-nums">{show(c.unit, t.value)}</div>
            </li>
          ))}
        </ol>
      </div>
      {c.quality.length > 0 && (
        <ul className="space-y-1 text-xs">
          {c.quality.map((q) => (
            <li key={q.code} className={q.level === "WARNING" ? "text-amber-800" : "text-muted-foreground"}>
              {q.level === "WARNING" ? "Check: " : "Note: "}
              {q.message}
            </li>
          ))}
        </ul>
      )}
      <details className="text-xs">
        <summary className="cursor-pointer font-medium text-primary">How this is worked out</summary>
        <dl className="mt-2 space-y-1">
          <div>
            <dt className="font-medium">Formula</dt>
            <dd className="text-muted-foreground">{def.formula}</dd>
          </div>
          <div>
            <dt className="font-medium">Where it comes from</dt>
            <dd className="text-muted-foreground">{def.source}</dd>
          </div>
          <div>
            <dt className="font-medium">Divided by</dt>
            <dd className="text-muted-foreground">{def.denominator}</dd>
          </div>
          <div>
            <dt className="font-medium">What makes it unreliable</dt>
            <dd>
              <ul className="list-disc pl-4 text-muted-foreground">
                {def.qualityRules.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </dd>
          </div>
        </dl>
      </details>
    </Card>
  );
}

export default async function HrInvestmentPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("analytics.view");
  const sp = await searchParams;
  const r = await hrInvestmentReport(ctx, sp.month || undefined);
  const manage = can(ctx.role, "hr.investment.manage");
  const lines = manage ? await listBenefitCosts(ctx, r.month) : [];
  const activeInitiatives = r.initiatives.filter((i) => i.status === "ACTIVE");
  const warnings = r.quality.filter((q) => q.level === "WARNING");
  return (
    <>
      <PageHeader
        title="Workforce cost and HR investment"
        description={`Workforce cost beside what the company spends on its people beyond pay, for ${r.month}: benefit and welfare costs HR records, approved training costs and recruitment costs. Salaries and statutory pay are workforce cost, never HR investment. Company-wide totals only: no person is named and no health information is kept. Figures come from the records as they stand now. A change is not an explanation: this page does not say what caused it.`}
      />
      <FilterBar>
        <FilterField label="Month">
          <Input type="month" name="month" defaultValue={r.month} />
        </FilterField>
      </FilterBar>
      <AnalyticsDownloads type="analytics-hr-investment" month={r.month} />

      <div className="grid gap-4 lg:grid-cols-2">
        <MetricCard_ c={r.workforceCost as CardData} def={METRIC_REGISTRY["workforce-cost"]} />
        {r.cards.map((c: HrInvestmentCard) => (
          <MetricCard_ key={c.id} c={c} def={HR_INVESTMENT_REGISTRY[c.id]} />
        ))}
      </div>

      <Section title="Where the investment went" description={`Benefits, approved training and recruitment for ${r.month}, beside the month before. A dash means nothing was recorded, not that it was zero.`}>
        <Table>
          <THead>
            <TR>
              <TH>What</TH>
              <TH>Kind</TH>
              <TH className="text-right">{r.month}</TH>
              <TH className="text-right">{r.previousMonth}</TH>
            </TR>
          </THead>
          <TBody>
            {r.breakdown.map((b) => (
              <TR key={b.key}>
                <TD>{b.label}</TD>
                <TD className="text-xs text-muted-foreground">{b.group}</TD>
                <TD className="text-right tabular-nums">{show("naira", b.current)}</TD>
                <TD className="text-right tabular-nums">{show("naira", b.previous)}</TD>
              </TR>
            ))}
            <TR>
              <TD className="font-medium">Total</TD>
              <TD />
              <TD className="text-right font-medium tabular-nums">{show("naira", r.cards[0].value)}</TD>
              <TD className="text-right font-medium tabular-nums">{show("naira", r.cards[0].previous)}</TD>
            </TR>
          </TBody>
        </Table>
      </Section>

      <Section
        title="HR initiatives"
        description={`What HR is trying to change, the figure that measures it, the figure the month before it started (frozen when it was created), the figure for ${r.month} (read from the system, never typed), the target, and what recorded against it has cost. ${r.noCauseNote}`}
      >
        {r.initiatives.length === 0 ? (
          <Empty>No initiative has been started.</Empty>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Initiative</TH>
                <TH>Measured by</TH>
                <TH>Started</TH>
                <TH className="text-right">Before it started</TH>
                <TH className="text-right">{r.month}</TH>
                <TH className="text-right">Target</TH>
                <TH>Against the baseline and target</TH>
                <TH className="text-right">Cost recorded</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {r.initiatives.map((i) => {
                const ch = CHANGE_TEXT[i.movementStatus];
                const tg = TARGET_TEXT[i.targetStatus];
                return (
                  <TR key={i.id} className={i.status === "CANCELLED" ? "text-muted-foreground" : ""}>
                    <TD>
                      <div className="font-medium">{i.name}</div>
                      {i.purpose && <div className="text-xs text-muted-foreground">{i.purpose}</div>}
                      {i.status !== "ACTIVE" && (
                        <div className="text-xs">
                          {i.status === "COMPLETED" ? "Completed" : "Cancelled"} {i.closedOn ? fmtDate(i.closedOn) : ""}
                          {i.closeNote ? `: ${i.closeNote}` : ""}
                        </div>
                      )}
                    </TD>
                    <TD className="text-xs">
                      {i.metricName}
                      <div className="text-muted-foreground">{i.betterWhen === "lower" ? "Lower is better" : "Higher is better"}</div>
                    </TD>
                    <TD>{fmtDate(i.startDate)}</TD>
                    <TD className="text-right tabular-nums">
                      {i.baseline === null ? <span className="text-xs text-amber-800">No figure for {i.baselineMonth}</span> : show(i.unit, i.baseline)}
                    </TD>
                    <TD className="text-right tabular-nums">{i.started ? show(i.unit, i.actual) : <span className="text-xs text-muted-foreground">Not started</span>}</TD>
                    <TD className="text-right tabular-nums">{show(i.unit, i.target)}</TD>
                    <TD className="space-y-1">
                      <div>
                        <Badge tone={ch.tone}>{i.movementStatus === "UNKNOWN" ? "No comparison" : ch.text.replace("the previous month", "the baseline")}</Badge>
                      </div>
                      <div>
                        <Badge tone={tg.tone}>{tg.text}</Badge>
                      </div>
                    </TD>
                    <TD className="text-right tabular-nums">{naira(i.cost)}</TD>
                    <TD>
                      {manage && i.status === "ACTIVE" && (
                        <div className="flex flex-col gap-1">
                          <ActionButton action={completeInitiativeAction.bind(null, i.id)} confirm="Mark this initiative as completed?" variant="outline">
                            Complete
                          </ActionButton>
                          <ActionButton action={cancelInitiativeAction.bind(null, i.id)} reason reasonPlaceholder="Why cancel it?" variant="outline">
                            Cancel
                          </ActionButton>
                        </div>
                      )}
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
        {manage && (
          <div className="mt-4">
            <p className="mb-2 text-sm font-medium">Start an initiative</p>
            <SmartForm
              columns={3}
              submitLabel="Start the initiative"
              action={createInitiativeAction}
              fields={[
                { name: "name", label: "Name", required: true },
                {
                  name: "metricId",
                  label: "Measured by",
                  type: "select",
                  required: true,
                  options: INITIATIVE_METRICS.map((m) => ({ value: m.id, label: `${m.name} (${m.unit === "naira" ? "₦" : m.unit}; ${m.betterWhen} is better)` })),
                },
                { name: "startDate", label: "Starts on (up to the end of this month)", type: "date", required: true },
                { name: "targetValue", label: "Target (₦, % or days)", type: "number", required: true, min: 0.01 },
                { name: "purpose", label: "What it is for (at most 500 characters)", span: 2 },
              ]}
            />
          </div>
        )}
      </Section>

      {manage && (
        <Section title={`Benefit and welfare costs recorded for ${r.month}`} description="Company-wide costs: health cover, group life, welfare support, wellness, staff events, other. Do not name a person or record anyone's health. A line is voided with a reason, never deleted. Costs are a record: nothing here pays or posts anything.">
          {lines.length === 0 ? (
            <Empty>No cost recorded with a date in this month.</Empty>
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Date</TH>
                  <TH>What for</TH>
                  <TH className="text-right">Amount</TH>
                  <TH>Initiative</TH>
                  <TH>Note</TH>
                  <TH />
                </TR>
              </THead>
              <TBody>
                {lines.map((c) => (
                  <TR key={c.id} className={c.voided ? "text-muted-foreground line-through" : ""}>
                    <TD>{fmtDate(c.incurredOn)}</TD>
                    <TD>{BENEFIT_CATEGORY_LABELS[c.category as (typeof BENEFIT_CATEGORIES)[number]] ?? c.category}</TD>
                    <TD className="text-right tabular-nums">{naira(c.amount)}</TD>
                    <TD className="text-xs">{r.initiatives.find((i) => i.id === c.initiativeId)?.name ?? ""}</TD>
                    <TD className="text-xs">{c.note ?? ""}</TD>
                    <TD>
                      {c.voided ? (
                        <span className="text-xs no-underline">Voided: {c.voidReason}</span>
                      ) : (
                        <ActionButton action={voidBenefitCostAction.bind(null, c.id)} reason reasonPlaceholder="Why void this line?" variant="outline">
                          Void
                        </ActionButton>
                      )}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
          <div className="mt-3">
            <SmartForm
              columns={3}
              submitLabel="Add the cost"
              action={addBenefitCostAction}
              fields={[
                { name: "category", label: "What for", type: "select", required: true, options: BENEFIT_CATEGORIES.map((k) => ({ value: k, label: BENEFIT_CATEGORY_LABELS[k] })) },
                { name: "amount", label: "Amount (₦)", type: "number", required: true, min: 0.01 },
                { name: "incurredOn", label: "Date it belongs to", type: "date", required: true },
                { name: "initiativeId", label: "Initiative (optional)", type: "select", options: [{ value: "", label: "None" }, ...activeInitiatives.map((i) => ({ value: i.id, label: i.name }))] },
                { name: "note", label: "Note (supplier, invoice reference; at most 200 characters)", span: 2 },
              ]}
            />
          </div>
        </Section>
      )}

      <Section title="Data quality" description="What to check before relying on these figures. A figure with nothing recorded is shown as not available, never as zero.">
        {warnings.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing to flag for this month.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {warnings.map((q) => (
              <li key={q.code} className="text-amber-800">
                Check: {q.message}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
