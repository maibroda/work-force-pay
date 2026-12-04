import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { listShiftDefinitions } from "@/server/services/shift-definitions";
import { formatClock, formatDuration } from "@/lib/shifts";
import { FormPanel, PageHeader, Section, Empty } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { ActionButton } from "@/components/action-button";
import { StatusBadge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { createShiftAction, setShiftActiveAction, updateShiftAction } from "@/app/actions/shift-definitions";

const TIME = { pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$", patternMessage: "Use a 24-hour clock time such as 07:00 or 19:30." };

export default async function ShiftsPage() {
  const ctx = await requirePage("operations.view");
  const shifts = await listShiftDefinitions(ctx);
  const manage = can(ctx.role, "operations.manage");
  return (
    <>
      <PageHeader
        title="Shift definitions"
        description="The shifts your company works: a code, a start and an end on the clock, an unpaid break, and whether it is a night shift. This list only describes shifts; it does not pay anyone, and nothing on a payroll changes because of it. A shift that ends at or before its start runs past midnight (the same time again is a full 24 hours). A shift is retired, never deleted."
      />
      <Section title="Your shifts" flush>
        <Table>
          <THead>
            <TR>
              <TH>Code</TH>
              <TH>Name</TH>
              <TH>Starts</TH>
              <TH>Ends</TH>
              <TH className="text-right">Length</TH>
              <TH className="text-right">Unpaid break</TH>
              <TH className="text-right">Paid hours</TH>
              <TH>Night</TH>
              <TH>Status</TH>
              {manage && <TH />}
            </TR>
          </THead>
          <TBody>
            {shifts.map((s) => (
              <TR key={s.id}>
                <TD className="font-mono text-xs">{s.code}</TD>
                <TD>{s.name}</TD>
                <TD>{formatClock(s.startMinute)}</TD>
                <TD>
                  {formatClock(s.endMinute)}
                  {s.crossesMidnight && <span className="ml-1 text-xs text-muted-foreground">(next day)</span>}
                </TD>
                <TD className="text-right">{formatDuration(s.lengthMinutes)}</TD>
                <TD className="text-right">{s.unpaidBreakMinutes ? formatDuration(s.unpaidBreakMinutes) : "None"}</TD>
                <TD className="text-right">{formatDuration(s.paidMinutes)}</TD>
                <TD>{s.isNight ? "Yes" : "No"}</TD>
                <TD>
                  <StatusBadge status={s.active ? "ACTIVE" : "INACTIVE"} />
                </TD>
                {manage && (
                  <TD className="whitespace-nowrap text-right">
                    <ActionButton
                      action={setShiftActiveAction.bind(null, s.id, !s.active)}
                      confirm={s.active ? "Retire this shift? It can no longer be chosen. Nothing already recorded changes." : "Bring this shift back?"}
                      variant="outline"
                    >
                      {s.active ? "Retire" : "Bring back"}
                    </ActionButton>
                  </TD>
                )}
              </TR>
            ))}
          </TBody>
        </Table>
        {!shifts.length && <Empty>No shifts yet. Add the shifts your company works, for example a 12-hour day and a 12-hour night.</Empty>}
      </Section>
      {manage ? (
        <>
          <FormPanel title="Add a shift">
            <SmartForm
              columns={3}
              submitLabel="Add shift"
              action={createShiftAction}
              fields={[
                { name: "code", label: "Code", required: true, placeholder: "e.g. D12", help: "Letters, numbers, dash or underscore, up to 12. It cannot be changed later." },
                { name: "name", label: "Name", required: true, placeholder: "e.g. 12-hour Day" },
                { name: "start", label: "Starts (24-hour clock)", required: true, placeholder: "07:00", ...TIME },
                { name: "end", label: "Ends (24-hour clock)", required: true, placeholder: "19:00", ...TIME, help: "At or before the start means it ends the next day." },
                { name: "unpaidBreakMinutes", label: "Unpaid break (minutes)", type: "number", min: 0, defaultValue: 0, help: "Taken off the length to get the paid hours. Use 0 for none." },
                { name: "isNight", label: "Night shift", type: "checkbox" },
              ]}
            />
          </FormPanel>
          {shifts.length > 0 && (
            <FormPanel title="Change a shift">
              <SmartForm
                columns={3}
                submitLabel="Save"
                action={updateShiftAction}
                fields={[
                  { name: "shiftId", label: "Shift", type: "select", required: true, options: shifts.map((s) => ({ value: s.id, label: `${s.code}: ${s.name}` })) },
                  { name: "name", label: "New name", help: "Leave blank to keep it." },
                  { name: "start", label: "New start", placeholder: "07:00", help: "Leave blank to keep it.", ...TIME, required: false },
                  { name: "end", label: "New end", placeholder: "19:00", help: "Leave blank to keep it.", ...TIME, required: false },
                  { name: "unpaidBreakMinutes", label: "New unpaid break (minutes)", help: "Leave blank to keep it." },
                  {
                    name: "isNight",
                    label: "Night shift",
                    type: "select",
                    options: [
                      { value: "", label: "Keep as it is" },
                      { value: "yes", label: "Yes, it is a night shift" },
                      { value: "no", label: "No, it is not" },
                    ],
                  },
                ]}
              />
            </FormPanel>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Only those who manage operations can change this list.</p>
      )}
    </>
  );
}
