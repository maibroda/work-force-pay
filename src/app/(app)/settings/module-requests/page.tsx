import { requirePage } from "@/lib/auth/session";
import { fmtDate } from "@/lib/dates";
import { can } from "@/lib/auth/permissions";
import { MODULES, PLANS, type ModuleKey, type PlanKey } from "@/lib/entitlements/catalogue";
import { listCompanyModules, listModuleRequests } from "@/server/services/module-requests";
import { decideModuleRequestAction } from "@/app/actions/module-requests";
import { ActionButton } from "@/components/action-button";
import { Empty, PageHeader, Section } from "@/components/page";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

const moduleName = (k: string) => MODULES[k as ModuleKey]?.name ?? k;
const STATUS: Record<string, string> = { PENDING: "Waiting", APPROVED: "Approved", DECLINED: "Declined", WITHDRAWN: "Withdrawn" };

/** Platform staff only (subscription.manage; every company administrator also holds bureau.manage, so that cannot open this page): the module requests companies have made. Approving adds the module through the subscription, with its history. */
export default async function ModuleRequestsPage() {
  const ctx = await requirePage("subscription.manage");
  const all = await listModuleRequests(ctx);
  const waiting = all.filter((r) => r.status === "PENDING");
  const decided = all.filter((r) => r.status !== "PENDING");
  const companies = can(ctx.role, "subscription.manage") ? await listCompanyModules(ctx) : [];
  return (
    <>
      <PageHeader
        title="Module requests"
        description="What companies have asked for. A request changes nothing until you approve it. Approving adds the module to the company's subscription (recorded in its history); declining needs a reason the company will read."
      />
      <Section title="Waiting for a decision" flush>
        {waiting.length === 0 ? (
          <Empty>No request is waiting.</Empty>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Asked</TH>
                <TH>Company</TH>
                <TH>Module</TH>
                <TH>By</TH>
                <TH>Their message</TH>
                <TH></TH>
              </TR>
            </THead>
            <TBody>
              {waiting.map((r) => (
                <TR key={r.id}>
                  <TD>{fmtDate(r.createdAt)}</TD>
                  <TD>{r.organization.name}</TD>
                  <TD>{moduleName(r.moduleKey)}</TD>
                  <TD>{r.requestedBy}</TD>
                  <TD className="max-w-md whitespace-pre-wrap">{r.message}</TD>
                  <TD className="space-x-2 whitespace-nowrap">
                    <ActionButton action={decideModuleRequestAction.bind(null, r.id, "APPROVE")} confirm={`Add ${moduleName(r.moduleKey)} to ${r.organization.name}'s subscription?`}>
                      Approve
                    </ActionButton>
                    <ActionButton action={decideModuleRequestAction.bind(null, r.id, "DECLINE")} reason reasonPlaceholder="Why? The company will read this." variant="outline">
                      Decline
                    </ActionButton>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Section>
      {companies.length > 0 && (
        <Section title="Companies and their modules" description="What each company has today. To change a plan, use the subscription service; this list only reads." flush>
          <Table>
            <THead>
              <TR>
                <TH>Company</TH>
                <TH>Plan</TH>
                <TH>Modules today</TH>
              </TR>
            </THead>
            <TBody>
              {companies.map((c) => (
                <TR key={c.id}>
                  <TD>
                    {c.name} <span className="text-xs text-muted-foreground">{c.code}</span>
                  </TD>
                  <TD>{c.planKey ? (PLANS[c.planKey as PlanKey]?.name ?? c.planKey) : "No subscription"}</TD>
                  <TD>{c.modules.length ? c.modules.map(moduleName).join(", ") : "—"}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Section>
      )}
      <Section title="Decided" description="Newest first." flush>
        {decided.length === 0 ? (
          <Empty>Nothing decided yet.</Empty>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Asked</TH>
                <TH>Company</TH>
                <TH>Module</TH>
                <TH>Answer</TH>
                <TH>By</TH>
                <TH>Note</TH>
              </TR>
            </THead>
            <TBody>
              {decided.map((r) => (
                <TR key={r.id}>
                  <TD>{fmtDate(r.createdAt)}</TD>
                  <TD>{r.organization.name}</TD>
                  <TD>{moduleName(r.moduleKey)}</TD>
                  <TD>
                    {STATUS[r.status] ?? r.status}
                    {r.decidedAt ? ` on ${fmtDate(r.decidedAt)}` : ""}
                  </TD>
                  <TD>{r.decidedBy ?? "—"}</TD>
                  <TD>{r.decisionNote ?? "—"}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Section>
    </>
  );
}
