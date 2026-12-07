import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { listRosters } from "@/server/services/rosters";
import { options } from "@/server/options";
import { fmtShort } from "@/lib/dates";
import { Empty, FormPanel, PageHeader, Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { StatusBadge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { createRosterAction } from "@/app/actions/rosters";

export default async function RosterPlansPage() {
  const ctx = await requirePage("operations.view");
  const [rows, o] = await Promise.all([listRosters(ctx), options(ctx)]);
  const manage = can(ctx.role, "operations.manage");
  return (
    <>
      <PageHeader
        title="Roster plans"
        description="Who is planned to work which shift at a site, over a range of dates. A roster is a plan only: it does not pay anyone, record attendance or change a deployment. Only people deployed at the site on a date can be put on it. A draft can be changed; a published roster is the plan in force; a locked roster is frozen."
        actions={<Link className="text-sm underline" href="/operations/roster-rotations">Rotations</Link>}
      />
      <Section title="Rosters" flush>
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              <TH>Site</TH>
              <TH>From</TH>
              <TH>To</TH>
              <TH className="text-right">Entries</TH>
              <TH>Status</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={r.id}>
                <TD><Link className="underline" href={`/operations/roster-plans/${r.id}`}>{r.name}</Link></TD>
                <TD>{r.beat.name}</TD>
                <TD>{fmtShort(r.startDate)}</TD>
                <TD>{fmtShort(r.endDate)}</TD>
                <TD className="text-right">{r.entryCount}</TD>
                <TD><StatusBadge status={r.status} /></TD>
              </TR>
            ))}
          </TBody>
        </Table>
        {!rows.length && <Empty>No rosters yet. Create one for a site, then fill it from a rotation or add days by hand.</Empty>}
      </Section>
      {manage ? (
        <FormPanel title="Create a roster">
          <SmartForm
            columns={3}
            submitLabel="Create draft"
            action={createRosterAction}
            fields={[
              { name: "beatId", label: "Site", type: "select", required: true, options: o.beats },
              { name: "name", label: "Name", required: true, placeholder: "e.g. March 2027" },
              { name: "startDate", label: "From", type: "date", required: true },
              { name: "endDate", label: "To", type: "date", required: true, help: "At most 366 days." },
            ]}
          />
        </FormPanel>
      ) : (
        <p className="text-sm text-muted-foreground">Only those who manage operations can create or change rosters.</p>
      )}
    </>
  );
}
