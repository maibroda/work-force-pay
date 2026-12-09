import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { fmtDate } from "@/lib/dates";
import { MODULES, PLANS, type ModuleKey, type PlanKey } from "@/lib/entitlements/catalogue";
import { getSubscription } from "@/server/services/subscriptions";
import { listMyModuleRequests, MAX_MESSAGE } from "@/server/services/module-requests";
import { requestModuleAction, withdrawModuleRequestAction } from "@/app/actions/module-requests";
import { ActionButton } from "@/components/action-button";
import { SmartForm } from "@/components/smart-form";
import { Empty, KV, PageHeader, Section } from "@/components/page";
import { StatusBadge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

const SOURCE: Record<string, string> = { PLAN: "In the plan", ADD_ON: "Added on", GRANDFATHERED: "Kept from before plans" };
const KIND: Record<string, string> = {
  CREATED: "Subscription made",
  PLAN_CHANGED: "Plan changed",
  MODULE_ADDED: "Module added",
  MODULE_REMOVED: "Module ended",
  LIMITS_CHANGED: "Limits changed",
  GRANDFATHERED: "Existing company given its modules",
};
const REQUEST_STATUS: Record<string, string> = { PENDING: "Waiting for a decision", APPROVED: "Approved", DECLINED: "Declined", WITHDRAWN: "Withdrawn" };
const moduleName = (k: string) => MODULES[k as ModuleKey]?.name ?? k;
const planName = (k: string) => PLANS[k as PlanKey]?.name ?? k;

/** The company's own plan and modules, for reading. Changing them is for platform staff (and a bureau, for its clients) and is not on this page. */
export default async function SubscriptionPage() {
  const ctx = await requirePage("subscription.view");
  const sub = await getSubscription(ctx);
  const mayRequest = can(ctx.role, "subscription.request");
  const requests = await listMyModuleRequests(ctx);
  const requestable = !sub
    ? []
    : (Object.keys(MODULES) as ModuleKey[]).filter((k) => k !== "core" && MODULES[k].status !== "planned" && !sub.modules.some((m) => m.moduleKey === k && m.active) && !requests.some((q) => q.moduleKey === k && q.status === "PENDING"));
  return (
    <>
      <PageHeader
        title="Subscription"
        description="The plan and modules your company has. To get another module, send a request below: it changes nothing until it has been decided."
      />
      {!sub ? (
        <Section title="Plan">
          <Empty>
            This company has no subscription recorded yet. Nothing is switched off for that reason: every module stays available.
          </Empty>
        </Section>
      ) : (
        <>
          <Section title="Plan">
            <KV
              cols={4}
              items={[
                ["Plan", planName(sub.planKey)],
                ["Status", <StatusBadge key="s" status={sub.status} />],
                ["Employees included", sub.employeeLimit ?? "No limit set"],
                ["Sales users included", sub.crmUserLimit ?? "No limit set"],
              ]}
            />
            <p className="mt-3 text-xs text-muted-foreground">
              Limits are recorded only. Nothing stops anyone at a limit yet. Chosen from the module catalogue of {sub.catalogueVersion}.
            </p>
          </Section>
          <Section title="Modules" flush>
            <Table>
              <THead>
                <TR>
                  <TH>Module</TH>
                  <TH>How it came</TH>
                  <TH>From</TH>
                  <TH>Until</TH>
                  <TH>Now</TH>
                </TR>
              </THead>
              <TBody>
                {sub.modules.map((m) => (
                  <TR key={m.id}>
                    <TD>{moduleName(m.moduleKey)}</TD>
                    <TD>{SOURCE[m.source] ?? m.source}</TD>
                    <TD>{fmtDate(m.startsOn)}</TD>
                    <TD>{m.endsOn ? fmtDate(m.endsOn) : "—"}</TD>
                    <TD>
                      <StatusBadge status={m.active ? "ACTIVE" : "ENDED"} />
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Section>
          {(mayRequest || requests.length > 0) && (
            <Section title="Ask for a module" description="Your company administrator can ask. Platform staff decide; nothing changes, and nothing is charged here, until they do.">
              {mayRequest && requestable.length > 0 && (
                <SmartForm
                  columns={2}
                  submitLabel="Send request"
                  action={requestModuleAction}
                  fields={[
                    { name: "moduleKey", label: "Module", type: "select", required: true, options: requestable.map((k) => ({ value: k, label: MODULES[k].name })) },
                    { name: "message", label: `Why you need it (up to ${MAX_MESSAGE.toLocaleString("en-US")} characters)`, type: "textarea", required: true, span: 2 },
                  ]}
                />
              )}
              {mayRequest && requestable.length === 0 && <p className="text-sm text-muted-foreground">There is no other module you can ask for right now.</p>}
              {requests.length > 0 && (
                <Table>
                  <THead>
                    <TR>
                      <TH>Asked</TH>
                      <TH>Module</TH>
                      <TH>By</TH>
                      <TH>Answer</TH>
                      <TH>Reason given</TH>
                      <TH></TH>
                    </TR>
                  </THead>
                  <TBody>
                    {requests.map((q) => (
                      <TR key={q.id}>
                        <TD>{fmtDate(q.createdAt)}</TD>
                        <TD>{moduleName(q.moduleKey)}</TD>
                        <TD>{q.requestedBy}</TD>
                        <TD>{REQUEST_STATUS[q.status] ?? q.status}{q.decidedAt ? ` on ${fmtDate(q.decidedAt)}` : ""}</TD>
                        <TD>{q.decisionNote ?? "—"}</TD>
                        <TD>
                          {mayRequest && q.status === "PENDING" && q.requestedByUserId === ctx.userId && (
                            <ActionButton action={withdrawModuleRequestAction.bind(null, q.id)} confirm="Withdraw this request?" variant="outline">
                              Withdraw
                            </ActionButton>
                          )}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              )}
            </Section>
          )}
          <Section title="History" description="Every change, oldest first. It cannot be edited." flush>
            <Table>
              <THead>
                <TR>
                  <TH>When</TH>
                  <TH>What</TH>
                  <TH>By</TH>
                  <TH>Reason</TH>
                </TR>
              </THead>
              <TBody>
                {sub.events.map((e) => (
                  <TR key={e.id}>
                    <TD>{fmtDate(e.createdAt)}</TD>
                    <TD>{KIND[e.kind] ?? e.kind}</TD>
                    <TD>{e.byName}</TD>
                    <TD>{e.reason ?? "—"}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Section>
        </>
      )}
      {!can(ctx.role, "subscription.manage") && <p className="text-xs text-muted-foreground">Your role can look at this page but not change it.</p>}
    </>
  );
}
