import type { Ctx } from "@/lib/auth/context";
import { rosterTemplateXlsx } from "@/lib/sheet-import";
import { iso } from "@/lib/dates";
import { formatClock } from "@/lib/shifts";
import { fullName } from "@/lib/utils";
import { assertCan, BusinessError, db } from "./_base";
import { listRosterPeople } from "./rosters";
import { listShiftDefinitions } from "./shift-definitions";

/**
 * The Excel format of the roster import, built for one roster: its heading row, the company's active shift codes and the people deployed at the site.
 * Reading only: it changes nothing. Open to whoever can use the import (operations.manage), for this company's rosters only.
 */
export async function rosterImportTemplate(ctx: Ctx, rosterId: string): Promise<{ buffer: Buffer; fileName: string }> {
  assertCan(ctx, "operations.manage");
  const roster = await db.roster.findFirst({ where: { id: rosterId, organizationId: ctx.orgId }, select: { name: true, startDate: true, endDate: true } });
  if (!roster) throw new BusinessError("Roster not found.");
  const [people, shifts] = await Promise.all([listRosterPeople(ctx, rosterId), listShiftDefinitions(ctx, { activeOnly: true })]);
  const buffer = await rosterTemplateXlsx({
    rosterName: roster.name,
    from: iso(roster.startDate),
    to: iso(roster.endDate),
    shifts: shifts.map((s) => ({ code: s.code, name: s.name, start: formatClock(s.startMinute), end: formatClock(s.endMinute) })),
    people: people.map((p) => ({ employeeNumber: p.employeeNumber, name: fullName(p) })),
  });
  return { buffer, fileName: `roster-import-${iso(roster.startDate)}-to-${iso(roster.endDate)}.xlsx` };
}
