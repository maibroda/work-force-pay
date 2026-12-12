import { requirePage } from "@/lib/auth/session";
import { AREA_LABELS, type SupportArea } from "@/lib/support-access";
import { supportEvents, supportGrantsForCompany } from "@/server/services/support-access";
import { ActionButton } from "@/components/action-button";
import { Empty, PageHeader, Section } from "@/components/page";
import { StatusBadge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { authoriseSupportAccessAction, declineSupportAccessAction, revokeSupportAccessAction } from "@/app/actions/support-access";

const when = (d: Date | null) => (d ? d.toLocaleString("en-GB", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" }) : "—");
const areaList = (areas: string[]) => areas.map((a) => AREA_LABELS[a as SupportArea] ?? a).join("; ");

/** The Company Administrator's view of break-glass support access: who has asked, say yes or no, take it away, and see where support looked. */
export default async function SupportAccessPage() {
  const ctx = await requirePage("support.access.manage");
  const grants = await supportGrantsForCompany(ctx);
  const now = new Date();
  const waiting = grants.filter((g) => g.status === "REQUESTED");
  const open = grants.filter((g) => g.status === "ACTIVE" && g.endsAt && g.endsAt > now);
  const past = grants.filter((g) => !waiting.includes(g) && !open.includes(g));
  const shown = [...open, ...past].slice(0, 5);
  const events = Object.fromEntries(await Promise.all(shown.map(async (g) => [g.id, await supportEvents(ctx, g.id)] as const)));
  return (
    <>
      <PageHeader
        title="Support access"
        description="Someone from WorkforcePay support can look at your records only if you say so. Access is read only, limited to the areas you see here, ends by itself (one to 24 hours), can never approve, pay or change anything, and every page they open is recorded below."
      />
      <Section title="Waiting for your answer" description="Nothing opens until you agree.">
        {waiting.length === 0 ? (
          <Empty>No request is waiting.</Empty>
        ) : (
          <div className="space-y-3">
            {waiting.map((g) => (
              <div key={g.id} className="rounded-md border p-4 text-sm">
                <p>
                  <b>{g.supportName}</b> asks for <b>{g.requestedHours} hour{g.requestedHours === 1 ? "" : "s"}</b>, read only, on: {areaList(g.areas)}.
                </p>
                <p className="mt-1 text-muted-foreground">Reason given: {g.reason}</p>
                <div className="mt-3 flex gap-2">
                  <ActionButton action={authoriseSupportAccessAction.bind(null, g.id)} confirm={`Let ${g.supportName} look at these records, read only, for ${g.requestedHours} hour(s) from now?`}>
                    Authorise
                  </ActionButton>
                  <ActionButton action={declineSupportAccessAction.bind(null, g.id)} reason variant="outline">
                    Decline
                  </ActionButton>
                </div>
              </div>
            ))}
          </div>
        )}
      </Section>
      <Section title="Open now">
        {open.length === 0 ? (
          <Empty>Nobody from support has access at the moment.</Empty>
        ) : (
          <div className="space-y-3">
            {open.map((g) => (
              <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                <span>
                  <b>{g.supportName}</b> can look until <b>{when(g.endsAt)}</b>: {areaList(g.areas)}.
                </span>
                <ActionButton action={revokeSupportAccessAction.bind(null, g.id)} reason variant="destructive">
                  Revoke now
                </ActionButton>
              </div>
            ))}
          </div>
        )}
      </Section>
      <Section title="History" description="Newest first. The access record of the five most recent is shown below." flush>
        {grants.length === 0 ? (
          <Empty>No request has been made.</Empty>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Asked</TH>
                <TH>Support person</TH>
                <TH>Areas</TH>
                <TH>Status</TH>
                <TH>Window</TH>
                <TH>Allowed or closed by</TH>
              </TR>
            </THead>
            <TBody>
              {grants.map((g) => (
                <TR key={g.id}>
                  <TD>{when(g.requestedAt)}</TD>
                  <TD>{g.supportName}</TD>
                  <TD className="text-xs">{areaList(g.areas)}</TD>
                  <TD>
                    <StatusBadge status={g.status === "ACTIVE" ? "ACTIVE" : g.status === "REQUESTED" ? "PENDING" : "INACTIVE"} /> {g.status === "ACTIVE" && g.endsAt && g.endsAt <= now ? "ENDED" : g.status}
                  </TD>
                  <TD className="text-xs">{g.startsAt ? `${when(g.startsAt)} to ${when(g.endsAt)}` : "—"}</TD>
                  <TD className="text-xs">{g.closedBy ? `${g.closedBy}${g.closeReason ? `: ${g.closeReason}` : ""}` : (g.authorisedBy ?? "—")}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Section>
      {shown.map((g) => (
        <Section key={g.id} title={`Where ${g.supportName} looked (${when(g.requestedAt)})`} description="The page or action only, never what was on it." flush>
          {events[g.id].length === 0 ? (
            <Empty>Nothing recorded yet.</Empty>
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>When</TH>
                  <TH>What</TH>
                  <TH>Where</TH>
                </TR>
              </THead>
              <TBody>
                {events[g.id].map((e) => (
                  <TR key={e.id}>
                    <TD>{when(e.createdAt)}</TD>
                    <TD>{e.kind}</TD>
                    <TD className="text-xs">{e.path ?? "—"}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Section>
      ))}
    </>
  );
}
