import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { iso } from "@/lib/dates";
import { watDate } from "@/lib/payroll/hourly";
import { options } from "@/server/options";
import { BusinessError } from "@/server/services/_base";
import { getPunchSetting, punchReport, type PunchReportRow, type ReportPunch } from "@/server/services/punches";
import { Empty, FilterBar, FilterField, FormPanel, PageHeader, Section } from "@/components/page";
import { ActionButton } from "@/components/action-button";
import { PunchForm } from "@/components/punch-form";
import { SmartForm } from "@/components/smart-form";
import { Input, Select } from "@/components/ui/input";
import { correctPunchAction, setPunchTimesEnabledAction } from "@/app/actions/punches";

const SOURCE: Record<string, string> = { SUPERVISOR: "supervisor", SHARED_DEVICE: "shared device" };
const clock = (t: Date) => new Date(t.getTime() + 3_600_000).toISOString().slice(11, 16); // Lagos is UTC+1 all year
const cell = (p: ReportPunch | null) => (p ? `${clock(p.at)}${p.corrected ? " (corrected)" : ""}${p.skewed ? " (clock off)" : ""}` : "none");

/** When people arrived and left, against the rostered shift. Display only: it never changes hours, attendance days or pay. */
export default async function PunchesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("operations.view");
  const sp = await searchParams;
  const today = watDate(new Date());
  const from = sp.from ?? iso(new Date(new Date(`${today}T00:00:00Z`).getTime() - 6 * 86_400_000));
  const to = sp.to ?? today;
  const setting = await getPunchSetting(ctx);
  const o = await options(ctx);
  const beatId = sp.beatId ?? "";
  let problem: string | null = null;
  let rows: PunchReportRow[] = [];
  let truncated = false;
  if (beatId) {
    try {
      const r = await punchReport(ctx, { from, to, beatId });
      rows = r.rows;
      truncated = r.truncated;
    } catch (e) {
      if (e instanceof BusinessError) problem = e.message;
      else throw e;
    }
  }
  const record = can(ctx.role, "attendance.record");
  const correct = can(ctx.role, "attendance.approve");
  const correctable = rows.flatMap((r) => [r.inPunch ? { r, p: r.inPunch, what: "Arrived" } : null, r.outPunch ? { r, p: r.outPunch, what: "Left" } : null]).filter((x): x is NonNullable<typeof x> => Boolean(x));
  return (
    <>
      <PageHeader
        title="Punch times"
        description="When a person arrived at and left a site, compared with the shift they were rostered on. A supervisor or a shared device at the site enters the times. For information only: it never changes hours, attendance days or pay, and no location is recorded."
      />
      <Section title="The setting">
        <p className="text-sm">
          Punch times are <b>{setting.enabled ? "switched on" : "switched off"}</b> for your company. {setting.enabled ? "" : "While they are off nobody can record or correct one."}
        </p>
        {can(ctx.role, "settings.manage") && (
          <div className="mt-2">
            <ActionButton action={setPunchTimesEnabledAction.bind(null, !setting.enabled)} variant="outline" confirm={setting.enabled ? "Switch punch times off? Times already recorded are kept." : "Switch punch times on?"}>
              {setting.enabled ? "Switch off" : "Switch on"}
            </ActionButton>
          </div>
        )}
      </Section>
      {setting.enabled && record && (
        <FormPanel title="Record an arrival or leaving time">
          <PunchForm people={o.employees} sites={o.beats} today={today} />
          <p className="mt-2 text-xs text-muted-foreground">Times are Nigerian time. A person can only be recorded at a site they are deployed to, and never by themselves. A night shift stays on the day it started. The device clock is compared with the server clock and flagged if more than 5 minutes apart.</p>
        </FormPanel>
      )}
      <FilterBar>
        <FilterField label="Site">
          <Select name="beatId" defaultValue={beatId} className="min-w-56">
            <option value="">Choose a site</option>
            {o.beats.map((b) => (
              <option key={b.value} value={b.value}>{b.label}</option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="From">
          <Input type="date" name="from" defaultValue={from} />
        </FilterField>
        <FilterField label="To">
          <Input type="date" name="to" defaultValue={to} />
        </FilterField>
      </FilterBar>
      {problem && <p className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{problem}</p>}
      <Section title="Against the roster" flush>
        {!beatId ? (
          <Empty>Choose a site to see its punch times (up to 31 days at a time).</Empty>
        ) : rows.length === 0 ? (
          <Empty>No punches, and nobody rostered on a published roster, between {from} and {to}.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Person</th>
                  <th className="px-3 py-2">Rostered</th>
                  <th className="px-3 py-2">Arrived</th>
                  <th className="px-3 py-2">Left</th>
                  <th className="px-3 py-2">Late (min)</th>
                  <th className="px-3 py-2">Early (min)</th>
                  <th className="px-3 py-2">Notes</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className="border-t">
                    <td className="px-3 py-1.5 whitespace-nowrap">{r.date}</td>
                    <td className="px-3 py-1.5">{r.employeeNumber} {r.employeeName}</td>
                    <td className="px-3 py-1.5">{r.shiftCodes.length ? r.shiftCodes.join(" + ") : "not rostered"}</td>
                    <td className="px-3 py-1.5">{cell(r.inPunch)}</td>
                    <td className="px-3 py-1.5">{cell(r.outPunch)}</td>
                    <td className="px-3 py-1.5">{r.lateMinutes ?? "—"}</td>
                    <td className="px-3 py-1.5">{r.earlyMinutes ?? "—"}</td>
                    <td className="px-3 py-1.5 text-xs text-muted-foreground">
                      {[r.missingIn && r.missingOut ? "no punch" : r.missingIn ? "no arrival" : r.missingOut ? "no leaving time" : "", r.skewed ? "device clock off by over 5 minutes" : "", r.notRostered ? "not on a published roster" : ""].filter(Boolean).join("; ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {truncated && <p className="px-3 py-2 text-xs text-muted-foreground">Only the first rows are shown. Choose fewer days.</p>}
        <p className="px-3 py-2 text-xs text-muted-foreground">Late and early are measured against the rostered shift (a 24-hour double from its first start to its last end) with no grace and no rounding yet. They are for information and are not used for pay.</p>
      </Section>
      {setting.enabled && correct && correctable.length > 0 && (
        <FormPanel title="Correct a punch">
          <p className="mb-2 text-sm text-muted-foreground">The original is kept and a new time replaces it. You cannot correct a time you recorded yourself, or one that is about you.</p>
          <SmartForm
            columns={3}
            submitLabel="Correct"
            action={correctPunchAction}
            fields={[
              { name: "punchId", label: "Punch", type: "select", required: true, options: correctable.map(({ r, p, what }) => ({ value: p.id, label: `${r.employeeNumber} ${r.date} ${what} ${clock(p.at)} (${SOURCE[p.source]})` })) },
              { name: "punchedAt", label: "New time (YYYY-MM-DDTHH:mm, Nigerian time)", type: "text", required: true },
              { name: "reason", label: "Reason", type: "text", required: true },
            ]}
          />
        </FormPanel>
      )}
    </>
  );
}
