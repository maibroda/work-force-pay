import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { COST_CATEGORY_LABELS, RECRUITMENT_METRIC_IDS, RECRUITMENT_REGISTRY, type RecruitmentCard, type TargetStatus } from "@/lib/recruitment-metrics";
import type { ChangeStatus } from "@/lib/hr-metrics";
import { naira } from "@/lib/money";
import { fmtDate } from "@/lib/dates";
import { recruitmentReport } from "@/server/services/recruitment-analytics";
import { listMetricTargets } from "@/server/services/metric-targets";
import { setMetricTargetAction } from "@/app/actions/analytics-targets";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { AnalyticsDownloads } from "@/components/analytics-downloads";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { SmartForm } from "@/components/smart-form";
import { Empty, FilterBar, FilterField, PageHeader, Section } from "@/components/page";

/** A figure as the card shows it: days, naira with kobo, or a percentage. */
const show = (c: { unit: RecruitmentCard["unit"] }, v: number | null) => (v === null ? "—" : c.unit === "naira" ? naira(v) : c.unit === "percent" ? `${v}%` : `${v} days`);

/** What a change means. It says only better or worse than the previous month. */
const CHANGE_TEXT: Record<ChangeStatus, { text: string; tone: "green" | "red" | "gray" | "blue" }> = {
  BETTER: { text: "Better than the previous month", tone: "green" },
  WORSE: { text: "Worse than the previous month", tone: "red" },
  UNCHANGED: { text: "Unchanged from the previous month", tone: "gray" },
  CHANGED: { text: "Changed from the previous month", tone: "blue" },
  UNKNOWN: { text: "No comparison available", tone: "gray" },
};
/** Against the target: it says only meets or misses, never why. */
const TARGET_TEXT: Record<TargetStatus, { text: string; tone: "green" | "red" | "gray" }> = {
  MEETS: { text: "Meets the target", tone: "green" },
  MISSES: { text: "Misses the target", tone: "red" },
  NO_TARGET: { text: "No target set", tone: "gray" },
  UNKNOWN: { text: "No figure to compare", tone: "gray" },
};

function signed(c: RecruitmentCard) {
  if (c.change === null) return "—";
  const sign = c.change > 0 ? "+" : "";
  const amount = c.unit === "naira" ? naira(c.change) : c.unit === "percent" ? `${c.change} points` : `${c.change} days`;
  return `${sign}${amount}${c.changePct === null ? "" : ` (${sign}${c.changePct}%)`}`;
}

const label = (k: string) => k.replace(/_/g, " ").toLowerCase().replace(/^\w/, (x) => x.toUpperCase());

function MetricCard_({ c }: { c: RecruitmentCard }) {
  const def = RECRUITMENT_REGISTRY[c.id];
  const ch = CHANGE_TEXT[c.status];
  const tg = TARGET_TEXT[c.targetStatus];
  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-semibold">{c.name}</h3>
        <Badge tone={ch.tone}>{ch.text}</Badge>
      </div>
      {c.value === null ? <p className="text-sm text-amber-800">{c.notAvailable}</p> : <p className="text-2xl font-semibold tabular-nums">{show(c, c.value)}</p>}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Previous month</dt>
        <dd className="text-right tabular-nums">{show(c, c.previous)}</dd>
        <dt className="text-muted-foreground">Change</dt>
        <dd className="text-right tabular-nums">{signed(c)}</dd>
        <dt className="text-muted-foreground">Target</dt>
        <dd className="text-right tabular-nums">
          {c.target === null ? <span className="text-muted-foreground">No target set</span> : show(c, c.target)}
          {c.target !== null && (
            <span className="ml-2 align-middle">
              <Badge tone={tg.tone}>{tg.text}</Badge>
            </span>
          )}
        </dd>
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
              <div className="tabular-nums">{show(c, t.value)}</div>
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

function Bands({ rows }: { rows: Array<{ band: string; count: number }> }) {
  const max = Math.max(...rows.map((r) => r.count), 1);
  return (
    <ul className="space-y-1.5 text-sm">
      {rows.map((r) => (
        <li key={r.band} className="grid grid-cols-[8rem_1fr_2rem] items-center gap-3">
          <span>{r.band}</span>
          <span className="h-2.5 rounded-full bg-muted">
            <span className="block h-2.5 rounded-full bg-primary/70" style={{ width: `${(r.count / max) * 100}%` }} />
          </span>
          <span className="text-right tabular-nums text-xs text-muted-foreground">{r.count}</span>
        </li>
      ))}
    </ul>
  );
}

export default async function RecruitmentAnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("analytics.view");
  const sp = await searchParams;
  const r = await recruitmentReport(ctx, sp.month || undefined);
  // the targets table is shared with the other analytics pages (productivity from A5), so this page lists only its own metrics
  const targets = (await listMetricTargets(ctx)).filter((t) => t.metricId in RECRUITMENT_REGISTRY);
  const setTargets = can(ctx.role, "metric.target.manage");
  const top = Math.max(...r.funnel.stages.map((s) => s.count), 1);
  const warnings = r.quality.filter((q) => q.level === "WARNING");
  return (
    <>
      <PageHeader
        title="Recruitment"
        description={`Time to fill, time to hire, cost per hire and offer acceptance for ${r.month}, each with its definition, the previous month, six months of trend and its target; then the funnel, where applicants come from, and how long vacancies and candidates have been open. Counts and totals only: no candidate is named. Figures come from the records as they stand now. A change is not an explanation: this page does not say what caused it.`}
      />
      <FilterBar>
        <FilterField label="Month">
          <Input type="month" name="month" defaultValue={r.month} />
        </FilterField>
      </FilterBar>
      <AnalyticsDownloads type="analytics-recruitment" month={r.month} />

      <div className="grid gap-4 lg:grid-cols-2">
        {r.cards.map((c) => (
          <MetricCard_ key={c.id} c={c} />
        ))}
      </div>

      <Section
        title="The funnel"
        description={`Candidates who applied from ${r.funnel.from} to ${r.funnel.to}, at the furthest step their records show. The system keeps no history of a candidate's stage, so a step is shown from an interview, an offer or the stage they are at now. Recent applicants have not had time to go further.`}
      >
        <ul className="space-y-2 text-sm">
          {r.funnel.stages.map((s) => (
            <li key={s.key} className="grid grid-cols-[9rem_1fr_3rem] items-center gap-3">
              <span>{s.label}</span>
              <span className="h-3 rounded-full bg-muted">
                <span className="block h-3 rounded-full bg-primary/70" style={{ width: `${(s.count / top) * 100}%` }} />
              </span>
              <span className="text-right tabular-nums">{s.count}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">In the pipeline now, whatever the application date: {r.funnel.inPipeline}.</p>
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Where applicants come from" description="Applicants and hires by source, for the same candidates as the funnel.">
          {r.bySource.length === 0 ? (
            <Empty>No applicants in these months.</Empty>
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Source</TH>
                  <TH className="text-right">Applied</TH>
                  <TH className="text-right">Hired</TH>
                </TR>
              </THead>
              <TBody>
                {r.bySource.map((s) => (
                  <TR key={s.source}>
                    <TD>{label(s.source)}</TD>
                    <TD className="text-right tabular-nums">{s.applied}</TD>
                    <TD className="text-right tabular-nums">{s.hired}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Section>
        <Section title="How long vacancies have been open" description={`Approved requisitions still open today, from the day they were approved. ${r.ageing.requisitions.open} open; ${r.ageing.requisitions.pastTargetStart} past their target start date. On-hold, filled and closed requisitions are not counted.`}>
          <Bands rows={r.ageing.requisitions.bands} />
        </Section>
        <Section title="How long candidates have waited" description={`${r.ageing.candidates.total} candidate(s) in the pipeline now, from their last change of stage.`}>
          <Bands rows={r.ageing.candidates.bands} />
        </Section>
      </div>

      <Section title="Targets" description="A target is a number to compare a figure with. A figure is compared with the target that was in force on the last day of its month. Every target is kept as history; to change one, set a new one from a later day.">
        {targets.length === 0 ? (
          <Empty>No target is set.</Empty>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Metric</TH>
                <TH>From</TH>
                <TH className="text-right">Target</TH>
                <TH>Set by</TH>
                <TH>Note</TH>
              </TR>
            </THead>
            <TBody>
              {targets.map((t) => (
                <TR key={t.id}>
                  <TD>{RECRUITMENT_REGISTRY[t.metricId as keyof typeof RECRUITMENT_REGISTRY]?.name ?? t.metricId}</TD>
                  <TD>{fmtDate(t.effectiveFrom)}</TD>
                  <TD className="text-right tabular-nums">{show({ unit: RECRUITMENT_REGISTRY[t.metricId as keyof typeof RECRUITMENT_REGISTRY]?.unit ?? "days" }, t.value)}</TD>
                  <TD>{t.setBy}</TD>
                  <TD className="text-xs text-muted-foreground">{t.note ?? ""}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        {setTargets && (
          <div className="mt-4">
            <SmartForm
              columns={3}
              submitLabel="Set the target"
              action={setMetricTargetAction}
              fields={[
                { name: "metricId", label: "Metric", type: "select", required: true, options: RECRUITMENT_METRIC_IDS.map((id) => ({ value: id, label: `${RECRUITMENT_REGISTRY[id].name} (${RECRUITMENT_REGISTRY[id].unit === "naira" ? "₦" : RECRUITMENT_REGISTRY[id].unit})` })) },
                { name: "value", label: "Target (days, ₦ or %)", type: "number", required: true, min: 0.01 },
                { name: "effectiveFrom", label: "Starts on", type: "date", required: true },
                { name: "note", label: "Note (at most 200 characters)", span: 3 },
              ]}
            />
          </div>
        )}
      </Section>

      <Section title="Data quality" description="What to check before relying on these figures. Costs come from the cost lines HR enters on each requisition; an empty month may mean none were entered.">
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
        <p className="mt-2 text-xs text-muted-foreground">Cost categories: {Object.values(COST_CATEGORY_LABELS).join(", ")}. Staff time and salaries are not counted.</p>
      </Section>
    </>
  );
}
