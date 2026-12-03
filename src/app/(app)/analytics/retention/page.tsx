import { requirePage } from "@/lib/auth/session";
import { RETENTION_MARKS, MIN_COHORT, type MarkFigure } from "@/lib/hire-retention";
import { retentionReport } from "@/server/services/hire-retention";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TFoot, TH, THead, TR } from "@/components/ui/table";
import { FilterBar, FilterField, PageHeader, Section } from "@/components/page";

/** One cell: the share still employed (only for a cohort of five or more), and always the counts. A mark not yet reached by everyone in the cohort says so; it is never a zero. */
function Cell({ f, shown }: { f: MarkFigure; shown: boolean }) {
  if (!f.measurable) return <span className="text-muted-foreground">not yet</span>;
  const total = f.retained + f.left + f.unknown;
  return (
    <div className="tabular-nums">
      {shown && <div className="font-medium">{f.ratePct === null ? "—" : `${f.ratePct}%`}</div>}
      <div className="text-xs text-muted-foreground">
        {f.retained} of {total}
        {f.unknown > 0 ? ` · ${f.unknown} unknown` : ""}
      </div>
    </div>
  );
}

export default async function RetentionPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("analytics.view");
  const sp = await searchParams;
  const r = await retentionReport(ctx, sp.month || undefined);
  const warnings = r.quality.filter((q) => q.level === "WARNING");
  const notes = r.quality.filter((q) => q.level === "INFO");
  return (
    <>
      <PageHeader
        title="Turnover and retention"
        description={`Of the direct employees who started in each of the twelve months up to ${r.throughMonth}, how many were still employed 30, 60, 90, 180 and 365 days after they started; and, month by month, how many left and how many moved to another place of work. Permanent, fixed-term, probation and casual staff are counted; consultants and interns are left out. Counts only: no names. A change is not an explanation, and no target is set, so nothing here is called good or bad.`}
      />
      <FilterBar>
        <FilterField label="Last start month shown">
          <Input type="month" name="month" defaultValue={r.throughMonth} max={r.today.slice(0, 7)} />
        </FilterField>
      </FilterBar>

      <Section
        title="Still employed after joining"
        description={`By the month people started. A mark is shown only once every person in the cohort has reached it, so a recent cohort is never made to look worse than it is. A cohort of fewer than ${MIN_COHORT} hires shows how many are still employed, without a percentage. The percentage is of those whose outcome is known.`}
      >
        <div className="overflow-x-auto">
          <Table>
            <THead>
              <TR>
                <TH>Started in</TH>
                <TH className="text-right">Hires</TH>
                {RETENTION_MARKS.map((m) => (
                  <TH key={m} className="text-right">
                    {m} days
                  </TH>
                ))}
              </TR>
            </THead>
            <TBody>
              {r.cohorts.map((c) => (
                <TR key={c.cohort}>
                  <TD className="font-mono text-xs">{c.cohort}</TD>
                  <TD className="text-right tabular-nums">{c.hires}</TD>
                  {RETENTION_MARKS.map((m) => (
                    <TD key={m} className="text-right">
                      {c.hires === 0 ? <span className="text-muted-foreground">—</span> : <Cell f={c.marks[m]} shown={c.shown} />}
                    </TD>
                  ))}
                </TR>
              ))}
            </TBody>
            <TFoot>
              <TR>
                <TD className="font-medium">All of these months</TD>
                <TD className="text-right font-medium tabular-nums">{r.overall.hires}</TD>
                {RETENTION_MARKS.map((m) => (
                  <TD key={m} className="text-right">
                    <Cell f={r.overall.marks[m]} shown />
                  </TD>
                ))}
              </TR>
            </TFoot>
          </Table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">The last row adds up only the cohorts that have reached each mark, so the longer marks rest on the older cohorts. It is shown even when a single cohort is small.</p>
      </Section>

      <Section title="Left, and moved, by month" description="Leavers are direct employees whose exit was approved, by last working day. 'Moved' counts approved permanent, client and location transfers by their effective date: those people are still employed. Temporary transfers, reliefs, replacements and shift changes are not counted. A person who moved twice counts twice.">
        <div className="overflow-x-auto">
          <Table>
            <THead>
              <TR>
                <TH>Month</TH>
                <TH className="text-right">Left</TH>
                <TH className="text-right">Moved, not left</TH>
              </TR>
            </THead>
            <TBody>
              {r.months.map((m) => (
                <TR key={m.month}>
                  <TD className="font-mono text-xs">{m.month}</TD>
                  <TD className="text-right tabular-nums">{m.leavers}</TD>
                  <TD className="text-right tabular-nums">{m.moved}</TD>
                </TR>
              ))}
            </TBody>
            <TFoot>
              <TR>
                <TD className="font-medium">Twelve months</TD>
                <TD className="text-right font-medium tabular-nums">{r.totals.leavers}</TD>
                <TD className="text-right font-medium tabular-nums">{r.totals.moved}</TD>
              </TR>
            </TFoot>
          </Table>
        </div>
      </Section>

      <Section title="Data quality" description="What to check before relying on these figures.">
        {warnings.length === 0 && notes.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing to flag.</p>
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
    </>
  );
}
