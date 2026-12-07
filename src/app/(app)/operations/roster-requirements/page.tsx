import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { listBeatRequirements } from "@/server/services/roster-requirements";
import { options } from "@/server/options";
import { formatClock } from "@/lib/shifts";
import { BeatRequirementsEditor } from "@/components/roster-forms";
import { Empty, FilterBar, FilterField, PageHeader, Section } from "@/components/page";
import { Select } from "@/components/ui/input";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default async function RosterRequirementsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requirePage("operations.view");
  const manage = can(ctx.role, "operations.manage");
  const o = await options(ctx);
  const beatId = o.beats.some((b) => b.value === sp.beatId) ? (sp.beatId as string) : (o.beats[0]?.value ?? "");
  const data = beatId ? await listBeatRequirements(ctx, beatId) : null;
  const retired = data?.cells.filter((c) => !c.shiftActive) ?? [];
  return (
    <>
      <PageHeader
        title="Site requirements"
        description="How many people a site needs on each shift on each weekday, for example two on D12 and two on N12 every day. Rosters of the site are checked against it and show a warning for each day and shift that has fewer people planned than needed. People are counted once, over every roster of the site. Only warnings: nothing is blocked and nothing is paid. A site with nothing set is not checked."
        crumbs={[{ href: "/operations/roster-plans", label: "Roster plans" }]}
      />
      {o.beats.length ? (
        <FilterBar>
          <FilterField label="Site">
            <Select name="beatId" defaultValue={beatId}>
              {o.beats.map((b) => (
                <option key={b.value} value={b.value}>
                  {b.label}
                </option>
              ))}
            </Select>
          </FilterField>
        </FilterBar>
      ) : (
        <Empty>No sites yet.</Empty>
      )}
      {data && (
        <>
          <Section title="Needed on each shift, each day">
            {data.shifts.length ? (
              manage ? (
                <BeatRequirementsEditor key={beatId} beatId={beatId} shifts={data.shifts.map((s) => ({ id: s.id, code: s.code, name: `${s.name} ${formatClock(s.startMinute)} to ${formatClock(s.endMinute)}` }))} cells={data.cells.filter((c) => c.shiftActive)} />
              ) : (
                <div className="overflow-x-auto">
                  <table className="text-sm">
                    <thead>
                      <tr>
                        <th className="px-2 py-1 text-left font-medium">Shift</th>
                        {DAYS.map((x) => (
                          <th key={x} className="px-2 py-1 text-left font-medium">{x}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.shifts.map((s) => (
                        <tr key={s.id}>
                          <td className="px-2 py-1">{s.code}</td>
                          {DAYS.map((_, wd) => (
                            <td key={wd} className="px-2 py-1">{data.cells.find((c) => c.shiftDefinitionId === s.id && c.weekday === wd)?.requiredCount ?? "–"}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : (
              <Empty>
                There are no active shifts yet. Add them under <Link className="underline" href="/operations/shifts">Shifts</Link>.
              </Empty>
            )}
            <p className="mt-2 text-xs text-muted-foreground">A blank box means nobody is needed on that shift that day. A shift counts on the day it starts, so a night shift that starts on Monday evening counts for Monday. Saving replaces everything set for this site.</p>
            {manage ? null : <p className="mt-1 text-xs text-muted-foreground">Only those who manage operations can change these.</p>}
          </Section>
          {retired.length > 0 && (
            <p className="rounded border border-amber-200 bg-amber-50 px-3 py-1.5 text-sm">
              {retired.length} {retired.length === 1 ? "line is" : "lines are"} set on a retired shift ({[...new Set(retired.map((c) => c.shiftCode))].join(", ")}). They are ignored by the checks, and saving removes them.
            </p>
          )}
          <Section title="Hours with nobody required">
            {data.gaps === null ? (
              <p className="text-sm text-muted-foreground">Nothing is set for this site yet, so its rosters are not checked for coverage.</p>
            ) : data.gaps.length ? (
              <>
                <ul className="list-inside list-disc text-sm">
                  {data.gaps.map((g) => (
                    <li key={g}>{g}</li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-muted-foreground">For information only. If the site is staffed round the clock, add the shift that covers these hours.</p>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Every hour of the week has at least one shift required.</p>
            )}
          </Section>
        </>
      )}
      <p className="text-sm text-muted-foreground">
        See the warnings on a roster under <Link className="underline" href="/operations/roster-plans">Roster plans</Link>.
      </p>
    </>
  );
}
