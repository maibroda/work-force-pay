import { requirePage } from "@/lib/auth/session";
import { METRIC_REGISTRY, type ChangeStatus, type MetricCard } from "@/lib/hr-metrics";
import { naira } from "@/lib/money";
import { executiveDashboard } from "@/server/services/hr-metrics";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { AnalyticsDownloads } from "@/components/analytics-downloads";
import { FilterBar, FilterField, PageHeader, Section } from "@/components/page";

/** A figure as the card shows it. Money here is naira with kobo; the figures were summed exactly in the service. */
const show = (c: MetricCard, v: number | null) => (v === null ? "—" : c.unit === "naira" ? naira(v) : c.unit === "percent" ? `${v}%` : String(v));

/** What a change means. It only ever says better or worse than the previous month: there are no targets yet, so nothing is "on target". */
const STATUS_TEXT: Record<ChangeStatus, { text: string; tone: "green" | "red" | "gray" | "blue" }> = {
  BETTER: { text: "Better than the previous month", tone: "green" },
  WORSE: { text: "Worse than the previous month", tone: "red" },
  UNCHANGED: { text: "Unchanged from the previous month", tone: "gray" },
  CHANGED: { text: "Changed from the previous month", tone: "blue" },
  UNKNOWN: { text: "No comparison available", tone: "gray" },
};

function signed(c: MetricCard) {
  if (c.change === null) return "—";
  const sign = c.change > 0 ? "+" : "";
  const amount = c.unit === "naira" ? naira(c.change) : c.unit === "percent" ? `${c.change} points` : String(c.change);
  return `${sign}${amount}${c.changePct === null ? "" : ` (${sign}${c.changePct}%)`}`;
}

function Card_({ c }: { c: MetricCard }) {
  const def = METRIC_REGISTRY[c.id];
  const st = STATUS_TEXT[c.status];
  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-semibold">{c.name}</h3>
        <Badge tone={st.tone}>{st.text}</Badge>
      </div>
      {c.value === null ? (
        <p className="text-sm text-amber-800">{c.notAvailable}</p>
      ) : (
        <p className="text-2xl font-semibold tabular-nums">{show(c, c.value)}</p>
      )}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Previous month</dt>
        <dd className="text-right tabular-nums">{show(c, c.previous)}</dd>
        <dt className="text-muted-foreground">Change</dt>
        <dd className="text-right tabular-nums">{signed(c)}</dd>
        <dt className="text-muted-foreground">Target</dt>
        <dd className="text-right text-muted-foreground">No target set</dd>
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

export default async function ExecutiveDashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("analytics.view");
  const sp = await searchParams;
  const d = await executiveDashboard(ctx, sp.month || undefined);
  const r = d.reconciliation;
  const warnings = d.quality.filter((q) => q.level === "WARNING");
  const notes = d.quality.filter((q) => q.level === "INFO");
  return (
    <>
      <PageHeader
        title="Executive dashboard"
        description={`Headcount, staff turnover, workforce cost and invoiced revenue for ${d.month}, each with its definition, the previous month and the last six months. Figures are worked out from the records as they stand now (saved month-end snapshots come with a later piece); where a figure cannot be worked out it says why and shows no number. A change is not an explanation: this page does not say what caused it.`}
      />
      <FilterBar>
        <FilterField label="Month">
          <Input type="month" name="month" defaultValue={d.month} />
        </FilterField>
      </FilterBar>
      <AnalyticsDownloads type="analytics-executive" month={d.month} />
      <div className="grid gap-4 lg:grid-cols-2">
        {d.cards.map((c) => (
          <Card_ key={c.id} c={c} />
        ))}
      </div>
      <Section title="Data quality" description="What to check before relying on these figures.">
        {warnings.length === 0 && notes.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing to flag for this month.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {warnings.map((q) => (
              <li key={q.code} className="text-amber-800">
                Check: {q.message}
              </li>
            ))}
            {notes.map((q) => (
              <li key={q.code} className="text-muted-foreground">
                Note: {q.message}
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Reconciling with the Attrition report" description="The Attrition report counts every employee; this dashboard counts direct employees only. Both are right for what they count.">
        <dl className="grid max-w-xl grid-cols-2 gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Direct employees at month end (headcount card)</dt>
          <dd className="text-right tabular-nums">{r.directClosing}</dd>
          <dt className="text-muted-foreground">Consultants and interns at month end</dt>
          <dd className="text-right tabular-nums">{r.separateClosing}</dd>
          <dt className="font-medium">All employees at month end (Attrition report)</dt>
          <dd className="text-right font-medium tabular-nums">{r.allEmployeesClosing}</dd>
          <dt className="text-muted-foreground">Direct leavers in the month (turnover card)</dt>
          <dd className="text-right tabular-nums">{r.directLeavers}</dd>
          <dt className="font-medium">All leavers in the month (Attrition report)</dt>
          <dd className="text-right font-medium tabular-nums">{r.allEmployeesLeavers}</dd>
        </dl>
      </Section>
    </>
  );
}
