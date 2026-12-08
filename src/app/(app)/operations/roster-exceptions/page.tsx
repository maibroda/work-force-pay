import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { iso } from "@/lib/dates";
import { Empty, PageHeader, Section } from "@/components/page";
import { ActionButton } from "@/components/action-button";
import { StatusBadge } from "@/components/ui/badge";
import { getRosterExceptionsSetting, listExceptions, previewException, type ExceptionListRow, type WarningCounts } from "@/server/services/roster-exceptions";
import { approveRosterExceptionAction, cancelRosterExceptionAction, rejectRosterExceptionAction, setRosterExceptionsEnabledAction } from "@/app/actions/roster-exceptions";

const when = (t: Date) => t.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const PREVIEW_MAX = 20;

const say = (x: ExceptionListRow) =>
  x.kind === "SWAP"
    ? `${x.person} on ${x.date} (${x.shiftCode}) swaps with ${x.otherPerson} on ${x.otherDate} (${x.otherShiftCode}).`
    : x.kind === "COVER"
      ? `${x.otherPerson} covers ${x.person} on ${x.date} (${x.shiftCode}).`
      : `${x.person} works a second shift ${x.shiftCode} on ${x.date}, a 24-hour double.`;

const counts = (c: WarningCounts) => `${c.total} (hours ${c.hours}, rest ${c.rest}, leave ${c.leave}, coverage ${c.coverage}, pairing ${c.pairing})`;

/** Swaps, covers and 24-hour doubles on rosters: asked for by one person, decided by another. A plan change only, never pay. */
export default async function RosterExceptionsPage() {
  const ctx = await requirePage("operations.view");
  const manage = can(ctx.role, "operations.manage");
  const approve = can(ctx.role, "attendance.approve");
  const [setting, rows] = await Promise.all([getRosterExceptionsSetting(ctx), listExceptions(ctx)]);
  const today = iso(new Date());
  const waiting = rows.filter((r) => r.status === "REQUESTED");
  const decided = rows.filter((r) => r.status !== "REQUESTED").slice(0, 50);
  const previews = new Map<string, Awaited<ReturnType<typeof previewException>>>();
  if (approve && setting.enabled) for (const r of waiting.slice(0, PREVIEW_MAX)) previews.set(r.id, await previewException(ctx, r.id));
  const mayDecide = (r: ExceptionListRow) => approve && setting.enabled && r.requestedByUserId !== ctx.userId && !(ctx.employeeId && r.involved.includes(ctx.employeeId));
  return (
    <>
      <PageHeader
        title="Roster exceptions"
        description="A swap between two people, a cover for someone who cannot work, or a 24-hour double (two shifts in a day). One person asks, someone else decides. Approving changes the roster plan only: it never changes attendance, deployments or pay."
      />
      <Section title="The setting">
        <p className="text-sm">
          Roster exceptions are <b>{setting.enabled ? "switched on" : "switched off"}</b> for your company. {setting.enabled ? "" : "While they are off nobody can ask for or approve one."}
        </p>
        {can(ctx.role, "settings.manage") && (
          <div className="mt-2">
            <ActionButton action={setRosterExceptionsEnabledAction.bind(null, !setting.enabled)} variant="outline" confirm={setting.enabled ? "Switch roster exceptions off? Requests already made are kept." : "Switch roster exceptions on?"}>
              {setting.enabled ? "Switch off" : "Switch on"}
            </ActionButton>
          </div>
        )}
        <p className="mt-2 text-xs text-muted-foreground">To ask for one, open a roster under <Link className="underline" href="/operations/roster-plans">Roster plans</Link>. Exceptions can be made on draft and published rosters, not locked ones. The person who asked, and anyone the request is about, can never decide it.</p>
      </Section>
      <Section title={`Waiting for a decision (${waiting.length})`}>
        {waiting.length === 0 ? (
          <Empty>Nothing is waiting.</Empty>
        ) : (
          <ul className="space-y-3 text-sm">
            {waiting.map((r) => {
              const p = previews.get(r.id);
              const passed = (r.otherDate && r.otherDate > r.date ? r.otherDate : r.date) < today;
              return (
                <li key={r.id} className="rounded border px-3 py-2">
                  <p>
                    <b>{r.kindLabel}</b> on <Link className="underline" href={`/operations/roster-plans/${r.rosterId}`}>{r.rosterName}</Link>: {say(r)} {passed && <span className="rounded bg-amber-100 px-1 text-xs text-amber-900">date passed</span>}
                  </p>
                  <p className="text-muted-foreground">Asked by {r.requestedBy} on {when(r.requestedAt)}. Reason: {r.reason}</p>
                  {p && p.ok && <p className="mt-1">Warnings on the roster: now {counts(p.before)}; after this change {counts(p.after)}.</p>}
                  {p && !p.ok && <p className="mt-1 text-amber-800">This can no longer be applied: {p.reason}</p>}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {mayDecide(r) && p?.ok && <ActionButton action={approveRosterExceptionAction.bind(null, r.id)} confirm="Approve this? The roster plan will change now.">Approve</ActionButton>}
                    {mayDecide(r) && <ActionButton action={rejectRosterExceptionAction.bind(null, r.id)} variant="outline" reason reasonPlaceholder="Why is it rejected?">Reject</ActionButton>}
                    {manage && <ActionButton action={cancelRosterExceptionAction.bind(null, r.id)} variant="outline" confirm="Cancel this request? The roster is not changed.">Cancel request</ActionButton>}
                  </div>
                  {approve && setting.enabled && !mayDecide(r) && <p className="mt-1 text-xs text-muted-foreground">You cannot decide this one: you asked for it or it is about you.</p>}
                </li>
              );
            })}
          </ul>
        )}
      </Section>
      <Section title="Recently decided">
        {decided.length === 0 ? (
          <Empty>Nothing decided yet.</Empty>
        ) : (
          <ul className="space-y-2 text-sm">
            {decided.map((r) => (
              <li key={r.id} className="rounded border px-3 py-2">
                <p>
                  <StatusBadge status={r.status} /> <b>{r.kindLabel}</b> on <Link className="underline" href={`/operations/roster-plans/${r.rosterId}`}>{r.rosterName}</Link>: {say(r)}
                </p>
                <p className="text-muted-foreground">
                  Asked by {r.requestedBy}; {r.status === "CANCELLED" ? "cancelled" : r.status === "APPROVED" ? "approved" : "rejected"} by {r.decidedBy} {r.decidedAt ? `on ${when(r.decidedAt)}` : ""}. {r.decisionNote ? `Note: ${r.decisionNote}.` : ""}
                  {r.warningsSeen ? ` Warnings seen: ${counts(r.warningsSeen.before)} before, ${counts(r.warningsSeen.after)} after.` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
