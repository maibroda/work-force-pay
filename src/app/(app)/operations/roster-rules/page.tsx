import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { listClientRosterRules } from "@/server/services/roster-checks";
import { DEFAULT_MIN_REST_HOURS, DEFAULT_WEEKLY_HOURS_CAP, MAX_MIN_REST_HOURS, MAX_WEEKLY_HOURS_CAP } from "@/lib/roster-checks";
import { Empty, FormPanel, PageHeader, Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { setClientRosterRuleAction } from "@/app/actions/rosters";

export default async function RosterRulesPage() {
  const ctx = await requirePage("operations.view");
  const rows = await listClientRosterRules(ctx);
  const manage = can(ctx.role, "operations.manage");
  return (
    <>
      <PageHeader
        title="Roster rules"
        description={`The limits rosters are checked against, per client. They only produce warnings on a roster: nothing is blocked and nothing is paid. A person's week is the paid hours (length minus the unpaid break) of all their rosters from Monday to Sunday; if their clients differ, the lowest limit applies. Rest is the time between the end of one shift and the start of the next; if two clients differ, the stricter minimum applies. A client with nothing set uses ${DEFAULT_WEEKLY_HOURS_CAP} hours a week and ${DEFAULT_MIN_REST_HOURS} hours of rest.`}
        crumbs={[{ href: "/operations/roster-plans", label: "Roster plans" }]}
      />
      <Section title="Clients" flush>
        <Table>
          <THead>
            <TR>
              <TH>Client</TH>
              <TH className="text-right">Weekly paid hours limit</TH>
              <TH className="text-right">Minimum rest (hours)</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={r.clientId}>
                <TD>{r.clientName}</TD>
                <TD className="text-right">{r.weeklyHoursCap ?? <span className="text-muted-foreground">{DEFAULT_WEEKLY_HOURS_CAP} (default)</span>}</TD>
                <TD className="text-right">{r.minRestHours ?? <span className="text-muted-foreground">{DEFAULT_MIN_REST_HOURS} (default)</span>}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
        {!rows.length && <Empty>No clients yet.</Empty>}
      </Section>
      {manage ? (
        rows.length > 0 && (
          <FormPanel title="Set a client's limits">
            <SmartForm
              columns={3}
              submitLabel="Save"
              action={setClientRosterRuleAction}
              fields={[
                { name: "clientId", label: "Client", type: "select", required: true, options: rows.map((r) => ({ value: r.clientId, label: r.clientName })) },
                { name: "weeklyHoursCap", label: "Weekly paid hours limit", type: "number", min: 1, max: MAX_WEEKLY_HOURS_CAP, help: `Blank means the default (${DEFAULT_WEEKLY_HOURS_CAP}). Saving replaces both limits for the client.` },
                { name: "minRestHours", label: "Minimum rest (hours)", type: "number", min: 0, max: MAX_MIN_REST_HOURS, help: `Blank means the default (${DEFAULT_MIN_REST_HOURS}). 0 turns the rest check off.` },
              ]}
            />
          </FormPanel>
        )
      ) : (
        <p className="text-sm text-muted-foreground">Only those who manage operations can change these limits.</p>
      )}
      <p className="text-sm text-muted-foreground">
        See the warnings on a roster under <Link className="underline" href="/operations/roster-plans">Roster plans</Link>.
      </p>
    </>
  );
}
