import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { notificationList } from "@/server/services/approval-history";
import { fmtDate } from "@/lib/dates";
import { Empty, PageHeader, Section } from "@/components/page";
import { ActionButton } from "@/components/action-button";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { markNotificationsReadAction } from "@/app/actions/notifications";

/** The person's own notification history. Every signed-in person has one, so it asks only for the right everyone holds. */
export default async function NotificationsPage() {
  const ctx = await requirePage("self.security");
  const { total, unread, entries, earlier } = await notificationList(ctx);
  return (
    <>
      <PageHeader title="Notifications" description="What is waiting for your decision, and what has waited for you before. Deciding is done on the page each one links to." />
      {unread > 0 && <ActionButton action={markNotificationsReadAction}>Mark all as read</ActionButton>}
      <Section title={`Waiting now: ${total}`} flush>
        {entries.length ? (
          <Table>
            <THead>
              <TR>
                <TH>What</TH>
                <TH>Reference</TH>
                <TH>Since</TH>
              </TR>
            </THead>
            <TBody>
              {entries.map((e) => (
                <TR key={`${e.queue}:${e.id}`}>
                  <TD>
                    <Link className="text-primary underline" href={e.href}>
                      {e.title}
                    </Link>{" "}
                    {e.unread && <Badge tone="blue">New</Badge>}
                  </TD>
                  <TD className="text-xs">{e.reference ?? ""}</TD>
                  <TD>{e.since ? fmtDate(new Date(e.since)) : ""}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        ) : (
          <Empty>Nothing is waiting for you.</Empty>
        )}
      </Section>
      <Section title="Earlier" description="No longer waiting for you: decided, returned or passed to someone else. The newest 100." flush>
        {earlier.length ? (
          <Table>
            <THead>
              <TR>
                <TH>What</TH>
                <TH>First shown</TH>
                <TH>Left your list</TH>
              </TR>
            </THead>
            <TBody>
              {earlier.map((e) => (
                <TR key={e.id}>
                  <TD>
                    <Link className="text-primary underline" href={e.href}>
                      {e.title}
                    </Link>
                  </TD>
                  <TD>{fmtDate(e.firstSeenAt)}</TD>
                  <TD>{fmtDate(e.leftAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        ) : (
          <Empty>Nothing yet.</Empty>
        )}
      </Section>
    </>
  );
}
