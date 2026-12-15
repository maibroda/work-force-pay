import { requirePage } from "@/lib/auth/session";
import { listErrorLog } from "@/server/services/error-log";
import { summariseErrors } from "@/lib/error-log";
import { PageHeader, Section, Stat, StatGrid } from "@/components/page";
import { Badge, type Tone } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

const WINDOWS = [7, 30, 90] as const;
const KIND_TONE: Record<string, Tone> = { UNEXPECTED: "red", BUSINESS: "amber", INPUT: "gray", DUPLICATE: "gray", PERMISSION: "gray" };
const when = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;

/** Error log: what failed for people in this company, counted, with no message text (docs/plans/error-log.md). Read only. */
export default async function ErrorLogPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("audit.view");
  const sp = await searchParams;
  const asked = Number(sp.days);
  const days = (WINDOWS as readonly number[]).includes(asked) ? asked : 30;
  const log = await listErrorLog(ctx, { days });
  const summary = summariseErrors(log.rows);
  const unexpected = log.rows.filter((r) => r.kind === "UNEXPECTED").reduce((n, r) => n + r.count, 0);
  return (
    <>
      <PageHeader
        title="Error log"
        description="Actions that failed for people in your company, counted. It shows the kind of problem and where it came from, never the message, because a message can contain a name, a number or an amount. Nothing here can be edited or deleted."
      />
      <div className="mb-4 flex gap-2 text-sm">
        {WINDOWS.map((w) => (
          <a key={w} href={`/settings/error-log?days=${w}`} className={w === days ? "font-semibold underline" : "text-muted-foreground underline"}>
            Last {w} days
          </a>
        ))}
      </div>
      <StatGrid cols={4}>
        <Stat label="Failed actions" value={String(log.totalFailures)} />
        <Stat label="Different problems" value={String(summary.length)} />
        <Stat label="People affected" value={String(new Set(log.rows.map((r) => r.userId)).size)} />
        <Stat label="Unexpected faults" value={String(unexpected)} />
      </StatGrid>
      <Section title="By problem" description="The same problem from the same place, added up. Unexpected faults are the ones to look at first: they are our side, not a rule refusing." flush>
        <Table>
          <THead>
            <TR>
              <TH>Problem</TH>
              <TH>Kind</TH>
              <TH>Where</TH>
              <TH className="text-right">Times</TH>
              <TH className="text-right">People</TH>
              <TH>Last seen</TH>
            </TR>
          </THead>
          <TBody>
            {summary.map((s) => (
              <TR key={`${s.code}-${s.source}`}>
                <TD>
                  {s.title} <span className="font-mono text-xs text-muted-foreground">{s.code}</span>
                </TD>
                <TD>
                  <Badge tone={KIND_TONE[s.kind] ?? "gray"}>{s.kind.toLowerCase()}</Badge>
                </TD>
                <TD className="font-mono text-xs">{s.source ?? "—"}</TD>
                <TD className="text-right">{s.total}</TD>
                <TD className="text-right">{s.people}</TD>
                <TD>{when(s.lastSeenAt)}</TD>
              </TR>
            ))}
            {!summary.length && (
              <TR>
                <TD colSpan={6} className="text-muted-foreground">
                  Nothing has failed in the last {days} days.
                </TD>
              </TR>
            )}
          </TBody>
        </Table>
      </Section>
      <Section title="By person and day" description="Who hit it, on which day. One line per person, problem and day." flush>
        <Table>
          <THead>
            <TR>
              <TH>Day</TH>
              <TH>Person</TH>
              <TH>Problem</TH>
              <TH>Where</TH>
              <TH>Needed</TH>
              <TH className="text-right">Times</TH>
              <TH>Detail</TH>
            </TR>
          </THead>
          <TBody>
            {log.rows.map((r) => (
              <TR key={r.id}>
                <TD>{r.day.toISOString().slice(0, 10)}</TD>
                <TD>{r.userName}</TD>
                <TD>{r.title}</TD>
                <TD className="font-mono text-xs">{r.source ?? "—"}</TD>
                <TD className="font-mono text-xs">{r.permission ?? "—"}</TD>
                <TD className="text-right">{r.count}</TD>
                <TD className="font-mono text-xs">{r.detail ?? "—"}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Section>
    </>
  );
}
