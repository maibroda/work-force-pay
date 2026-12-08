"use server";
import { actFor } from "./_run";
import * as rosters from "@/server/services/rosters";
import * as checks from "@/server/services/roster-checks";
import * as requirements from "@/server/services/roster-requirements";
import * as pairing from "@/server/services/roster-pairing";
import { readRosterSheet, ROSTER_SHEET_MAX_BYTES } from "@/lib/roster-sheet";
import { BusinessError } from "@/server/services/_base";
const act = actFor("rosters.ts");

type V = Record<string, unknown>;
const PLANS = "/operations/roster-plans";
const PATHS = [PLANS, "/operations/roster-rotations"];
const RULES = "/operations/roster-rules";
const REQUIREMENTS = "/operations/roster-requirements";
const text = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? Number(v) : typeof v === "number" ? v : NaN);

export async function createRotationAction(v: V) {
  return act("operations.manage", async (ctx) => {
    const row = await rosters.createRotation(ctx, { name: text(v.name), cycleWeeks: num(v.cycleWeeks) });
    return { message: `Rotation ${row.name} added. Now set its pattern.` };
  }, PATHS);
}

/** `cells` holds only the days that are a shift; every other day of the cycle is a day off. */
export async function setRotationPatternAction(rotationId: string, cells: Array<{ week: number; weekday: number; shiftDefinitionId: string | null }>) {
  return act("operations.manage", async (ctx) => {
    const r = await rosters.setRotationPattern(ctx, rotationId, Array.isArray(cells) ? cells : []);
    return { message: `Pattern saved: ${r.shiftDays} shift ${r.shiftDays === 1 ? "day" : "days"} in the cycle.` };
  }, PATHS);
}

export async function createRosterAction(v: V) {
  return act("operations.manage", async (ctx) => {
    const row = await rosters.createRoster(ctx, { beatId: text(v.beatId), name: text(v.name), startDate: text(v.startDate), endDate: text(v.endDate) });
    return { message: `Roster ${row.name} created as a draft.`, redirectTo: `${PLANS}/${row.id}` };
  }, PATHS);
}

export async function generateRosterAction(rosterId: string, rotationId: string, anchorDate: string, assignments: Array<{ employeeId: string; weekOffset: number }>) {
  return act("operations.manage", async (ctx) => {
    if (!Array.isArray(assignments) || !assignments.length) throw new BusinessError("Choose at least one person.");
    const r = await rosters.generateFromRotation(ctx, rosterId, { rotationId, anchorDate, assignments });
    const parts = [`${r.created} shifts placed`];
    if (r.replaced) parts.push(`${r.replaced} earlier generated entries replaced`);
    if (r.keptTyped) parts.push(`${r.keptTyped} days kept because you had set them by hand or imported them`);
    if (r.skippedNotDeployed) parts.push(`${r.skippedNotDeployed} days left empty because the person was not deployed here that day`);
    return { message: `${parts.join("; ")}.` };
  }, [`${PLANS}/${rosterId}`]);
}

/** A blank or "OFF" shift means a day off set on purpose. */
export async function setRosterEntryAction(rosterId: string, v: V) {
  return act("operations.manage", async (ctx) => {
    const shift = text(v.shiftDefinitionId);
    await rosters.setRosterEntry(ctx, rosterId, { employeeId: text(v.employeeId), date: text(v.date), shiftDefinitionId: shift && shift !== "OFF" ? shift : null });
    return { message: "Saved." };
  }, [`${PLANS}/${rosterId}`]);
}

export async function removeRosterDayAction(rosterId: string, v: V) {
  return act("operations.manage", async (ctx) => {
    await rosters.removeRosterEntry(ctx, rosterId, { employeeId: text(v.employeeId), date: text(v.date) });
    return { message: "Entry removed." };
  }, [`${PLANS}/${rosterId}`]);
}

export async function publishRosterAction(rosterId: string) {
  return act("operations.manage", async (ctx) => {
    const r = await rosters.publishRoster(ctx, rosterId);
    const w = r.warningCount ? ` It went out with ${r.warningCount} ${r.warningCount === 1 ? "warning" : "warnings"}; they are listed under Checks.` : "";
    return { message: `Published. It is now the plan in force for this site and these dates.${w}` };
  }, [PLANS, `${PLANS}/${rosterId}`]);
}

export async function unpublishRosterAction(rosterId: string) {
  return act("operations.manage", async (ctx) => {
    await rosters.unpublishRoster(ctx, rosterId);
    return { message: "Taken back to draft. It can be changed again." };
  }, [PLANS, `${PLANS}/${rosterId}`]);
}

export async function lockRosterAction(rosterId: string) {
  return act("operations.manage", async (ctx) => {
    await rosters.lockRoster(ctx, rosterId);
    return { message: "Locked. This roster is frozen." };
  }, [PLANS, `${PLANS}/${rosterId}`]);
}

/** The file arrives as base64 text (the screen reads it in the browser). Nothing is saved unless every row is right. */
export async function importRosterAction(rosterId: string, base64: string) {
  return act("operations.manage", async (ctx) => {
    const buf = Buffer.from(typeof base64 === "string" ? base64 : "", "base64");
    if (!buf.length) throw new BusinessError("The file is empty. Choose an Excel (.xlsx) file.");
    if (buf.length > ROSTER_SHEET_MAX_BYTES) throw new BusinessError("The file is larger than 2 MB. Split it into smaller files.");
    // a file that cannot be read says why, in words, instead of a general failure message
    const rows = await readRosterSheet(buf).catch((e) => {
      throw new BusinessError(e instanceof Error ? e.message : "The file could not be read.");
    });
    if (!rows.length) throw new BusinessError("The file has no rows below the headings.");
    const r = await rosters.importRosterEntries(ctx, rosterId, rows);
    if (r.errors.length) {
      const shown = r.errors.slice(0, 8).map((e) => e.message).join(" ");
      throw new BusinessError(`Nothing was saved. ${r.errors.length} ${r.errors.length === 1 ? "row needs" : "rows need"} fixing. ${shown}${r.errors.length > 8 ? ` ...and ${r.errors.length - 8} more.` : ""}`);
    }
    return { message: `${r.saved} entries imported.` };
  }, [`${PLANS}/${rosterId}`]);
}

/** A blank limit means the default. */
const optNum = (v: unknown) => (typeof v === "string" ? (v.trim() === "" ? null : Number(v)) : typeof v === "number" ? v : null);
export async function setClientRosterRuleAction(v: V) {
  return act("operations.manage", async (ctx) => {
    await checks.setClientRosterRule(ctx, { clientId: text(v.clientId), weeklyHoursCap: optNum(v.weeklyHoursCap), minRestHours: optNum(v.minRestHours) });
    return { message: "Saved. Rosters are checked against these limits from now on." };
  }, [RULES, PLANS]);
}

/** Adds a pairing rule to a site. `who` and `others` are choices such as GENDER:FEMALE or CATEGORY:<id>; `others` ANYONE (or blank) means any other person and shift ANY (or blank) means any shift. */
export async function addPairingRuleAction(beatId: string, v: V) {
  return act("operations.manage", async (ctx) => {
    await pairing.addPairingRule(ctx, beatId, { label: text(v.label), shiftDefinitionId: text(v.shiftDefinitionId) === "ANY" ? null : text(v.shiftDefinitionId) || null, who: text(v.who), minOthers: num(v.minOthers), others: text(v.others) === "ANYONE" ? null : text(v.others) || null });
    return { message: "Saved. Rosters of this site are checked against this rule from now on." };
  }, [REQUIREMENTS, PLANS]);
}

export async function removePairingRuleAction(ruleId: string) {
  return act("operations.manage", async (ctx) => {
    await pairing.removePairingRule(ctx, ruleId);
    return { message: "Removed. Rosters of this site are no longer checked against it." };
  }, [REQUIREMENTS, PLANS]);
}

/** `cells` holds only the shifts and days that need someone; every other day of every shift needs nobody. */
export async function setBeatRequirementsAction(beatId: string, cells: Array<{ shiftDefinitionId: string; weekday: number; requiredCount: number }>) {
  return act("operations.manage", async (ctx) => {
    const r = await requirements.setBeatRequirements(ctx, beatId, Array.isArray(cells) ? cells : []);
    return { message: r.lines ? `Saved. Rosters of this site are checked against these ${r.lines} ${r.lines === 1 ? "line" : "lines"} from now on.` : "Saved. This site now has no requirements, so rosters are not checked for coverage." };
  }, [REQUIREMENTS, PLANS]);
}
