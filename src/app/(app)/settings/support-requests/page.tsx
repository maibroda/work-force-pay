import { requirePage } from "@/lib/auth/session";
import { AREA_LABELS, DEFAULT_HOURS, MAX_HOURS, SUPPORT_AREAS, isLive } from "@/lib/support-access";
import { supportGrantsForSupport } from "@/server/services/support-access";
import { ActionButton } from "@/components/action-button";
import { Empty, PageHeader, Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { StatusBadge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { enterSupportCompanyAction, requestSupportAccessAction } from "@/app/actions/support-access";

const when = (d: Date | null) => (d ? d.toLocaleString("en-GB", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" }) : "—");

/** The platform administrator's view: ask to look at one company's records, then go in once its Company Administrator has agreed. Read only, and recorded. */
export default async function SupportRequestsPage() {
  const ctx = await requirePage("support.access.request");
  const grants = await supportGrantsForSupport(ctx);
  const now = new Date();
  return (
    <>
      <PageHeader
        title="Support requests"
        description="Ask a company's Company Administrator for read-only access to named areas of their records, for a limited time. You cannot see, change, approve or pay anything until they agree, and even then only what they allowed. Everything you open is recorded."
      />
      <Section title="Ask for access">
        <SmartForm
          columns={3}
          submitLabel="Send request"
          action={requestSupportAccessAction}
          fields={[
            { name: "companyCode", label: "Company code", required: true, help: "The company's own code." },
            { name: "hours", label: `Hours (1 to ${MAX_HOURS})`, type: "number", required: true, min: 1, max: MAX_HOURS, defaultValue: DEFAULT_HOURS },
            { name: "reason", label: "Why you need to look (at least 20 characters)", type: "textarea", required: true, span: 3 },
            ...SUPPORT_AREAS.map((a) => ({ name: `area_${a}`, label: AREA_LABELS[a], type: "checkbox" as const })),
          ]}
        />
      </Section>
      <Section title="My requests" flush>
        {grants.length === 0 ? (
          <Empty>You have not asked for access yet.</Empty>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Company</TH>
                <TH>Asked</TH>
                <TH>Status</TH>
                <TH>Window</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {grants.map((g) => {
                const live = isLive({ status: g.status, startsAt: g.startsAt, endsAt: g.endsAt, closedAt: g.closedAt }, now);
                return (
                  <TR key={g.id}>
                    <TD>{g.organization.name}</TD>
                    <TD>{when(g.requestedAt)}</TD>
                    <TD>
                      <StatusBadge status={live ? "ACTIVE" : g.status === "REQUESTED" ? "PENDING" : "INACTIVE"} /> {g.status === "ACTIVE" && !live ? "ENDED" : g.status}
                    </TD>
                    <TD className="text-xs">{g.startsAt ? `${when(g.startsAt)} to ${when(g.endsAt)}` : "—"}</TD>
                    <TD>{live && <ActionButton action={enterSupportCompanyAction.bind(null, g.id)}>Go in (read only)</ActionButton>}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </Section>
    </>
  );
}
