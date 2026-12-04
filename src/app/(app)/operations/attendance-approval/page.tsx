import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { describeChange } from "@/lib/attendance-approval";
import { iso } from "@/lib/dates";
import { options } from "@/server/options";
import { BusinessError } from "@/server/services/_base";
import { attendanceApprovalState, attendanceWaiting, listAttendanceForApproval } from "@/server/services/attendance-approval";
import { AttendanceApprovalSwitch } from "@/components/attendance-approval-switch";
import { AttendanceApprovalTable, type TableRow } from "@/components/attendance-approval-table";
import { ActionButton } from "@/components/action-button";
import { Empty, FilterBar, FilterField, PageHeader, Section } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import {
  approveAttendanceAction,
  approveWaitingAttendanceAction,
  setAttendanceApprovalAction,
  unapproveAttendanceAction,
} from "@/app/actions/attendance-approval";

const when = (t: Date) => t.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });

/** Where Operations (and the Company Administrator) approve the attendance days that were recorded, when the company requires it. */
export default async function AttendanceApprovalPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("attendance.approve");
  const sp = await searchParams;
  const now = new Date();
  const from = sp.from ?? iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
  const to = sp.to ?? iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)));
  const status = sp.status === "APPROVED" || sp.status === "ALL" ? sp.status : "WAITING";
  const [state, o] = await Promise.all([attendanceApprovalState(ctx.orgId), options(ctx)]);

  let problem: string | null = null;
  let rows: TableRow[] = [];
  let truncated = false;
  let waiting: Awaited<ReturnType<typeof attendanceWaiting>> = { count: 0, sites: [] };
  try {
    const r = await listAttendanceForApproval(ctx, { from, to, beatId: sp.beatId || undefined, status });
    truncated = r.truncated;
    rows = r.rows.map((x) => ({
      id: x.id,
      date: x.date,
      employeeNumber: x.employeeNumber,
      name: x.name,
      beatName: `${x.clientName} — ${x.beatName}`,
      attendanceStatus: x.attendanceStatus,
      hoursWorked: x.hoursWorked,
      overtimeHours: x.overtimeHours,
      approval: x.approval,
      recordedBy: x.recordedBy,
      own: x.own,
      approvedBy: x.approvedBy,
      locked: x.locked,
      history: x.history.map((h) => ({ id: h.id, kind: h.kind, reason: h.reason, changedBy: h.changedBy, changedAt: when(h.changedAt), summary: describeChange(h.before, h.after) })),
    }));
    waiting = await attendanceWaiting(ctx.orgId, new Date(`${from}T00:00:00Z`), new Date(`${to}T00:00:00Z`));
  } catch (e) {
    if (e instanceof BusinessError) problem = e.message;
    else throw e;
  }

  return (
    <>
      <PageHeader
        title="Attendance approval"
        description="When your company requires it, every day of attendance that is recorded or corrected waits here for someone else to approve it. Payroll still calculates with waiting days, but it cannot be submitted, approved or locked until they are approved. You can never approve a day you recorded or last corrected yourself."
      />
      <Section title="The setting">
        <AttendanceApprovalSwitch required={state.required} from={state.from} canChange={can(ctx.role, "settings.manage")} today={iso(new Date())} setAction={setAttendanceApprovalAction} />
      </Section>
      <FilterBar>
        <FilterField label="From">
          <Input type="date" name="from" defaultValue={from} />
        </FilterField>
        <FilterField label="To">
          <Input type="date" name="to" defaultValue={to} />
        </FilterField>
        <FilterField label="Site">
          <Select name="beatId" defaultValue={sp.beatId ?? ""} className="min-w-56">
            <option value="">All sites</option>
            {o.beats.map((b) => (
              <option key={b.value} value={b.value}>
                {b.label}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Show">
          <Select name="status" defaultValue={status}>
            <option value="WAITING">Waiting for approval</option>
            <option value="APPROVED">Approved</option>
            <option value="ALL">Waiting and approved</option>
          </Select>
        </FilterField>
      </FilterBar>

      {problem && <p className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{problem}</p>}

      {!state.required && (
        <p className="mb-4 rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          Attendance approval is switched off for your company, so no new day waits here. Any day that was still waiting from an earlier time does not hold payroll up.
        </p>
      )}

      {state.required && (
        <Section title="Waiting in these dates">
          {waiting.count === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing is waiting for approval between {from} and {to}.</p>
          ) : (
            <div className="space-y-2 text-sm">
              <p>
                <b>{waiting.count}</b> {waiting.count === 1 ? "day is" : "days are"} waiting for approval. A payroll for these dates cannot be submitted, approved or locked until {waiting.count === 1 ? "it is" : "they are"} approved.
              </p>
              <div className="flex flex-wrap gap-1">
                {waiting.sites.map((s) => (
                  <Badge key={s.beatId} tone="amber">
                    {s.beatName}: {s.count}
                  </Badge>
                ))}
              </div>
              <ActionButton
                action={approveWaitingAttendanceAction.bind(null, { from, to, beatId: sp.beatId || undefined })}
                confirm={`Approve every day waiting between ${from} and ${to}${sp.beatId ? " at the chosen site" : ""}, except the days you recorded yourself and days in a month whose payroll is closed? This is recorded.`}
                variant="success"
              >
                Approve everything waiting here (except my own)
              </ActionButton>
            </div>
          )}
        </Section>
      )}

      <Section title="Days" description={truncated ? "Showing the first 500 days: narrow the dates or the site." : undefined} flush>
        {rows.length === 0 ? (
          <Empty>No days for these filters.</Empty>
        ) : (
          <AttendanceApprovalTable rows={rows} approve={approveAttendanceAction} withdraw={unapproveAttendanceAction} />
        )}
      </Section>
    </>
  );
}
