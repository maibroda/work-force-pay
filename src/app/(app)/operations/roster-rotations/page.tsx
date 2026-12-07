import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { listRotations } from "@/server/services/rosters";
import { listShiftDefinitions } from "@/server/services/shift-definitions";
import { Empty, FormPanel, PageHeader, Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { RotationPatternEditor } from "@/components/roster-forms";
import { createRotationAction } from "@/app/actions/rosters";

export default async function RosterRotationsPage() {
  const ctx = await requirePage("operations.view");
  const [rotations, shifts] = await Promise.all([listRotations(ctx), listShiftDefinitions(ctx)]);
  const manage = can(ctx.role, "operations.manage");
  return (
    <>
      <PageHeader
        title="Rotations"
        description="A repeating pattern of shifts over 1 to 8 weeks, Monday to Sunday. A rotation is used to fill a roster: each person starts on a week of the cycle you choose, so a team can be staggered. A day left as Off is a day off. Changing a rotation does not change rosters that were already filled."
        crumbs={[{ href: "/operations/roster-plans", label: "Roster plans" }]}
      />
      {rotations.map((r) => (
        <Section key={r.id} title={`${r.name} (${r.cycleWeeks} ${r.cycleWeeks === 1 ? "week" : "weeks"})`}>
          {manage ? (
            <RotationPatternEditor rotationId={r.id} cycleWeeks={r.cycleWeeks} cells={r.cells} shifts={shifts.map((s) => ({ id: s.id, code: s.active ? s.code : `${s.code} (retired)` }))} />
          ) : (
            <p className="text-sm text-muted-foreground">{r.cells.length} shift days in the cycle.</p>
          )}
        </Section>
      ))}
      {!rotations.length && <Empty>No rotations yet. Add one, then set its pattern.</Empty>}
      {manage && (
        <FormPanel title="Add a rotation">
          <SmartForm
            columns={3}
            submitLabel="Add rotation"
            action={createRotationAction}
            fields={[
              { name: "name", label: "Name", required: true, placeholder: "e.g. 4 on, 2 off day-night" },
              { name: "cycleWeeks", label: "Weeks in the cycle", type: "number", required: true, min: 1, max: 8, defaultValue: 1 },
            ]}
          />
        </FormPanel>
      )}
    </>
  );
}
