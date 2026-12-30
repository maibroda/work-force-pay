import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { approvalOverview } from "@/server/services/waiting-on-me";
import { fmtDate } from "@/lib/dates";
import { Empty, PageHeader, Section } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

const words = (action: string) => action.charAt(0) + action.slice(1).toLowerCase().replace(/_/g, " ");

export default async function ApprovalOverviewPage() {
  const ctx = await requirePage("users.manage");
  const { total, rows, recent } = await approvalOverview(ctx);
  const areas = [...new Set(rows.map((r) => r.area))];
  return (
    <>
      <PageHeader title="Waiting approvals" description={`Everything waiting for a decision in your company, whoever it is waiting for: ${total} in all. Nothing is approved from this page; open the queue to see it.`} />
      {areas.map((area) => (
        <Section key={area} title={`${area}: ${rows.filter((r) => r.area === area).reduce((n, r) => n + r.count, 0)}`} flush>
          <Table>
            <THead>
              <TR>
                <TH>What</TH>
                <TH className="text-right">Waiting</TH>
                <TH>Longest waiting since</TH>
                <TH>Who can decide</TH>
              </TR>
            </THead>
            <TBody>
              {rows
                .filter((r) => r.area === area)
                .map((r) => (
                  <TR key={r.key}>
                    <TD>
                      <Link className="text-primary underline" href={r.href}>
                        {r.title}
                      </Link>{" "}
                      {r.overdue > 0 && <Badge tone="red">{r.overdue} overdue</Badge>}
                    </TD>
                    <TD className="text-right">{r.count}</TD>
                    <TD>{r.oldest ? fmtDate(new Date(r.oldest)) : "Not recorded"}</TD>
                    <TD className="whitespace-normal text-xs">{r.deciders}</TD>
                  </TR>
                ))}
            </TBody>
          </Table>
        </Section>
      ))}
      {!rows.length && <Empty>Nothing is waiting for a decision.</Empty>}

      {recent.length > 0 && (
        <Section title="Recent approvals and refusals" description="From the audit log." flush>
          <Table>
            <THead>
              <TR>
                <TH>When</TH>
                <TH>What was done</TH>
                <TH>By</TH>
              </TR>
            </THead>
            <TBody>
              {recent.map((r, i) => (
                <TR key={i}>
                  <TD>{fmtDate(r.at)}</TD>
                  <TD>{words(r.action)}</TD>
                  <TD className="text-xs">{r.by}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Section>
      )}
    </>
  );
}
