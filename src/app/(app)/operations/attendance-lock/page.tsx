import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { fmtDate } from "@/lib/dates";
import { watDate } from "@/lib/payroll/hourly";
import { BusinessError } from "@/server/services/_base";
import { attendanceLockOverview, getAttendanceLockSetting, listAttendanceLocks } from "@/server/services/attendance-lock";
import { Empty, FilterBar, FilterField, PageHeader, Section } from "@/components/page";
import { ActionButton } from "@/components/action-button";
import { Input } from "@/components/ui/input";
import { lockAttendanceAction, setAttendanceLockEnabledAction, unlockAttendanceAction } from "@/app/actions/attendance-lock";

/** The month before this one (Nigerian date): the one most often locked. */
const previousMonth = () => {
  const [y, m] = watDate(new Date()).split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

/** Locking a client's attendance for a finished month. It changes no pay and no invoice: while a month is locked, that client's days in it cannot be added, corrected, approved, withdrawn or taken by leave. */
export default async function AttendanceLockPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("operations.view");
  const sp = await searchParams;
  const month = sp.month ?? previousMonth();
  const setting = await getAttendanceLockSetting(ctx);
  const approver = can(ctx.role, "attendance.approve");
  let problem: string | null = null;
  let overview: Awaited<ReturnType<typeof attendanceLockOverview>> | null = null;
  let history: Awaited<ReturnType<typeof listAttendanceLocks>> = [];
  try {
    overview = await attendanceLockOverview(ctx, month);
    history = await listAttendanceLocks(ctx, { month });
  } catch (e) {
    if (e instanceof BusinessError) problem = e.message;
    else throw e;
  }
  const released = history.filter((h) => !h.live);
  return (
    <>
      <PageHeader
        title="Attendance lock"
        description="Lock a client's attendance for a finished month once everything is approved. While it is locked, that client's days in that month cannot be added, corrected, approved, withdrawn or taken by leave. It changes no pay and no invoice yet; invoicing from locked attendance comes later."
      />
      <Section title="The setting">
        <p className="text-sm">
          The attendance lock is <b>{setting.enabled ? "switched on" : "switched off"}</b> for your company. {setting.enabled ? "" : "While it is off nobody can lock a month. Locks already made stay in force."}
        </p>
        {can(ctx.role, "settings.manage") && (
          <div className="mt-2">
            <ActionButton action={setAttendanceLockEnabledAction.bind(null, !setting.enabled)} variant="outline" confirm={setting.enabled ? "Switch the attendance lock off? Locks already made stay in force." : "Switch the attendance lock on?"}>
              {setting.enabled ? "Switch off" : "Switch on"}
            </ActionButton>
          </div>
        )}
      </Section>
      <FilterBar>
        <FilterField label="Month">
          <Input type="month" name="month" defaultValue={month} />
        </FilterField>
      </FilterBar>
      {problem && <p className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{problem}</p>}
      <Section title={`Clients in ${month}`} flush>
        {!overview || overview.clients.length === 0 ? (
          <Empty>No attendance is recorded for any client in {month}.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="px-3 py-2">Client</th>
                  <th className="px-3 py-2">Days recorded</th>
                  <th className="px-3 py-2">Waiting for approval</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {overview.clients.map((c) => (
                  <tr key={c.clientId} className="border-t">
                    <td className="px-3 py-1.5">{c.clientName}</td>
                    <td className="px-3 py-1.5">{c.days}</td>
                    <td className="px-3 py-1.5">{c.waiting}</td>
                    <td className="px-3 py-1.5">
                      {c.lock ? `Locked by ${c.lock.lockedBy} on ${fmtDate(c.lock.lockedAt)} (${c.lock.dayCount} days)` : !c.ended ? "Month not finished" : c.waiting > 0 ? "Approve the waiting days first" : "Not locked"}
                    </td>
                    <td className="px-3 py-1.5 whitespace-nowrap">
                      {approver && c.lock && (
                        <ActionButton action={unlockAttendanceAction.bind(null, c.lock.id)} variant="outline" reason reasonPlaceholder="Why is it being unlocked?">
                          Unlock
                        </ActionButton>
                      )}
                      {approver && !c.lock && setting.enabled && c.ended && c.waiting === 0 && (
                        <ActionButton action={lockAttendanceAction.bind(null, c.clientId, month)} confirm={`Lock ${c.clientName} for ${month}? Its days cannot be changed until someone unlocks the month.`}>
                          Lock
                        </ActionButton>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="px-3 py-2 text-xs text-muted-foreground">You cannot lock a month in which you recorded or corrected any of the client&apos;s days: someone else has to. Unlocking needs a reason and is kept in the history.</p>
      </Section>
      {released.length > 0 && (
        <Section title="Released locks" flush>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="px-3 py-2">Client</th>
                  <th className="px-3 py-2">Locked by</th>
                  <th className="px-3 py-2">Released by</th>
                  <th className="px-3 py-2">Reason</th>
                </tr>
              </thead>
              <tbody>
                {released.map((h) => (
                  <tr key={h.id} className="border-t">
                    <td className="px-3 py-1.5">{h.clientName}</td>
                    <td className="px-3 py-1.5">{h.lockedBy}, {fmtDate(h.lockedAt)}</td>
                    <td className="px-3 py-1.5">{h.releasedBy}, {h.releasedAt ? fmtDate(h.releasedAt) : ""}</td>
                    <td className="px-3 py-1.5">{h.releaseReason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </>
  );
}
