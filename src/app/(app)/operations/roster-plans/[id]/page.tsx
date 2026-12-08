import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getRoster, listRosterPeople, listRotations } from "@/server/services/rosters";
import { listShiftDefinitions } from "@/server/services/shift-definitions";
import { checkRoster } from "@/server/services/roster-checks";
import { eachDay, fmtShort, iso } from "@/lib/dates";
import { weekdayIndex, mondayOf } from "@/lib/rosters";
import { fullName } from "@/lib/utils";
import { Empty, FormPanel, PageHeader, Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { ActionButton } from "@/components/action-button";
import { RosterGenerateForm, RosterImportForm } from "@/components/roster-forms";
import { StatusBadge } from "@/components/ui/badge";
import { lockRosterAction, publishRosterAction, removeRosterDayAction, setRosterEntryAction, unpublishRosterAction } from "@/app/actions/rosters";

const DAY = ["M", "T", "W", "T", "F", "S", "S"];
const KIND: Record<string, string> = { WEEKLY_HOURS: "Too many hours", MIN_REST: "Too little rest", LEAVE: "On approved leave" };
const SOURCE: Record<string, string> = { GENERATED: "from a rotation", MANUAL: "set by hand", IMPORT: "imported" };

export default async function RosterPlanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePage("operations.view");
  const manage = can(ctx.role, "operations.manage");
  const roster = await getRoster(ctx, id);
  const [people, shifts, rotations, checked] = await Promise.all([listRosterPeople(ctx, id), listShiftDefinitions(ctx), listRotations(ctx), checkRoster(ctx, id)]);
  const warnings = checked.warnings;
  const coverage = checked.coverage;
  const pairing = checked.pairing;
  const total = warnings.length + coverage.length + pairing.length;
  const days = eachDay(roster.startDate, roster.endDate);
  const draft = roster.status === "DRAFT";
  const cell = new Map(roster.entries.map((e) => [`${e.employeeId}|${iso(e.date)}`, e]));
  const rowPeople = new Map<string, { id: string; label: string }>();
  for (const p of people) rowPeople.set(p.id, { id: p.id, label: `${p.employeeNumber} ${fullName(p)}` });
  for (const e of roster.entries) if (!rowPeople.has(e.employeeId)) rowPeople.set(e.employeeId, { id: e.employeeId, label: `${e.employee.employeeNumber} ${fullName(e.employee)}` });
  const rows = [...rowPeople.values()].filter((p) => roster.entries.some((e) => e.employeeId === p.id)).sort((a, b) => a.label.localeCompare(b.label));
  const activeShifts = shifts.filter((s) => s.active);
  return (
    <>
      <PageHeader
        title={roster.name}
        crumbs={[{ href: "/operations/roster-plans", label: "Roster plans" }]}
        description={`${roster.beat.name}, ${fmtShort(roster.startDate)} to ${fmtShort(roster.endDate)}. A plan only: it does not pay anyone or change attendance.`}
        actions={
          manage ? (
            <>
              {draft && <ActionButton action={publishRosterAction.bind(null, id)} confirm={`Publish this roster? It becomes the plan in force for this site and these dates.${total ? ` It has ${total} ${total === 1 ? "warning" : "warnings"} (see Checks); publishing is still allowed.` : ""}`}>Publish</ActionButton>}
              {roster.status === "PUBLISHED" && (
                <>
                  <ActionButton action={unpublishRosterAction.bind(null, id)} variant="outline" confirm="Take this roster back to draft so it can be changed?">Back to draft</ActionButton>
                  <ActionButton action={lockRosterAction.bind(null, id)} variant="outline" confirm="Lock this roster? A locked roster is frozen for good and cannot be taken back to draft.">Lock</ActionButton>
                </>
              )}
            </>
          ) : undefined
        }
      />
      <p className="mb-3 text-sm">
        Status: <StatusBadge status={roster.status} /> {roster.publishedBy && <span className="text-muted-foreground">published by {roster.publishedBy}</span>} {roster.lockedBy && <span className="text-muted-foreground">locked by {roster.lockedBy}</span>}
      </p>
      <Section title="The plan" flush>
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="text-xs">
              <thead>
                <tr>
                  <th className="sticky left-0 bg-background px-2 py-1 text-left font-medium">Person</th>
                  {days.map((x) => (
                    <th key={iso(x)} className={`px-1 py-1 text-center font-normal ${weekdayIndex(x) >= 5 ? "text-muted-foreground" : ""}`} title={fmtShort(x)}>
                      <div>{DAY[weekdayIndex(x)]}</div>
                      <div>{x.getUTCDate()}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} className="border-t">
                    <td className="sticky left-0 whitespace-nowrap bg-background px-2 py-1">{p.label}</td>
                    {days.map((x) => {
                      const e = cell.get(`${p.id}|${iso(x)}`);
                      const shift = e?.shiftDefinition?.code;
                      return (
                        <td key={iso(x)} className="px-0.5 py-1 text-center" title={e ? `${shift ?? "Day off"}, ${SOURCE[e.source]}` : undefined}>
                          {e ? <span className={`inline-block min-w-8 rounded px-1 ${shift ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>{shift ?? "off"}</span> : ""}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>This roster is empty. Fill it from a rotation, import a sheet or add days by hand.</Empty>
        )}
      </Section>
      <Section title={`Checks (${total} ${total === 1 ? "warning" : "warnings"})`}>
        {warnings.length > 0 && (
          <ul className="space-y-1 text-sm">
            {warnings.map((x, i) => (
              <li key={i} className="rounded border border-amber-200 bg-amber-50 px-3 py-1.5">
                <b>{KIND[x.kind]}:</b> {x.employeeNumber} {x.employeeName}, {x.kind === "WEEKLY_HOURS" ? "week of " : ""}{fmtShort(x.date)}. {x.message}
              </li>
            ))}
          </ul>
        )}
        {coverage.length > 0 && (
          <>
            <p className="mt-3 mb-1 text-sm font-medium">Not enough people on a shift ({coverage.length})</p>
            <ul className="space-y-1 text-sm">
              {coverage.map((x, i) => (
                <li key={i} className="rounded border border-amber-200 bg-amber-50 px-3 py-1.5">
                  <b>Coverage:</b> {fmtShort(x.date)}. {x.message}
                </li>
              ))}
            </ul>
          </>
        )}
        {pairing.length > 0 && (
          <>
            <p className="mt-3 mb-1 text-sm font-medium">Not enough company on a shift ({pairing.length})</p>
            <ul className="space-y-1 text-sm">
              {pairing.map((x, i) => (
                <li key={i} className="rounded border border-amber-200 bg-amber-50 px-3 py-1.5">
                  <b>Pairing:</b> {fmtShort(x.date)}. {x.message} {x.people.map((p) => `${p.employeeNumber} ${p.employeeName}`.trim()).join(", ")}.
                </li>
              ))}
            </ul>
          </>
        )}
        {total === 0 && <p className="text-sm text-muted-foreground">Nothing to warn about: no one is over their weekly hours or short of rest, no shift falls on approved leave, every shift the site needs is covered, and every pairing rule is met.</p>}
        <p className="mt-2 text-xs text-muted-foreground">Warnings only: they never stop you saving, publishing or locking. Each person is judged over every roster they are on. The limits are set per client under <Link className="underline" href="/operations/roster-rules">Roster rules</Link>; what the site needs, and who must be together, are set under <Link className="underline" href="/operations/roster-requirements">Site requirements</Link>.</p>
      </Section>
      {manage && draft && (
        <>
          <FormPanel title="Fill from a rotation">
            {rotations.length ? (
              <RosterGenerateForm
                rosterId={id}
                rotations={rotations.map((r) => ({ id: r.id, name: r.name, cycleWeeks: r.cycleWeeks }))}
                people={people.map((p) => ({ id: p.id, label: `${p.employeeNumber} ${fullName(p)}` }))}
                defaultAnchor={iso(mondayOf(roster.startDate))}
              />
            ) : (
              <p className="text-sm text-muted-foreground">There is no rotation yet. <Link className="underline" href="/operations/roster-rotations">Add one</Link> first. Filling replaces only what was filled from a rotation before; days you set by hand or imported stay as they are. Days when a person is not deployed here are left empty.</p>
            )}
          </FormPanel>
          <FormPanel title="Set one day by hand">
            <SmartForm
              columns={3}
              submitLabel="Save"
              action={setRosterEntryAction.bind(null, id)}
              fields={[
                { name: "employeeId", label: "Person", type: "select", required: true, options: people.map((p) => ({ value: p.id, label: `${p.employeeNumber} ${fullName(p)}` })) },
                { name: "date", label: "Date", type: "date", required: true },
                { name: "shiftDefinitionId", label: "Shift", type: "select", required: true, options: [{ value: "OFF", label: "Day off" }, ...activeShifts.map((s) => ({ value: s.id, label: `${s.code}: ${s.name}` }))] },
              ]}
            />
          </FormPanel>
          <FormPanel title="Import from Excel">
            <p className="mb-2 text-sm text-muted-foreground">Download the Excel format below (it lists the people at this site and the shift codes), fill it in and upload it. An .xlsx file with the headings <b>Employee number</b>, <b>Date</b> (such as 2027-03-01) and <b>Shift</b> (a shift code, or OFF). If any row is wrong, nothing is saved and the wrong rows are listed. Each row replaces what was on that person and date.</p>
            <RosterImportForm rosterId={id} />
          </FormPanel>
          {roster.entries.length > 0 && (
            <FormPanel title="Remove one day">
              <SmartForm
                columns={3}
                submitLabel="Remove"
                action={removeRosterDayAction.bind(null, id)}
                fields={[
                  { name: "employeeId", label: "Person", type: "select", required: true, options: rows.map((p) => ({ value: p.id, label: p.label })) },
                  { name: "date", label: "Date", type: "date", required: true },
                ]}
              />
            </FormPanel>
          )}
        </>
      )}
      {manage && !draft && <p className="text-sm text-muted-foreground">{roster.status === "LOCKED" ? "This roster is locked and cannot be changed." : "This roster is published. Take it back to draft to change it."}</p>}
    </>
  );
}
