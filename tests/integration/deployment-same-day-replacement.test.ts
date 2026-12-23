import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { approveMovement, createMovement, deployEmployee, deploymentOn, listDeployments, recordAttendance, resolveMismatch, supervisorToday } from "@/server/services/operations";
import { attendanceActor, attendanceWorld, type AttendanceWorld } from "../attendance-fixture";
import { another, isolatedOrg } from "../helpers";

/**
 * Audit gap G9: when someone is redeployed with the same start date as an existing deployment, the earlier
 * record used to be DELETED. It is now kept as an ended, one-day record with a reason, and every reader of
 * deployments that works by date ignores it, so nobody is counted twice. Invented data only.
 */
const Y = 2088;
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("same-day replacement keeps the original deployment (G9)", () => {
  let w: AttendanceWorld;
  let replacedId: string;
  let newId: string;

  beforeAll(async () => {
    w = await attendanceWorld(Y);
    const before = await db.deployment.findFirstOrThrow({ where: { organizationId: w.t.org.id, employeeId: w.emp.id } });
    replacedId = before.id;
    // Same employee, same start date as the existing deployment, different site.
    const res = await deployEmployee(w.ops, { employeeId: w.emp.id, beatId: w.other.id, startDate: `${Y - 1}-07-01`, shift: "DAY" });
    newId = res.deployment.id;
  });

  it("keeps the earlier record, ended on the replacement date, with the reason and a link to the new one", async () => {
    const old = await db.deployment.findUniqueOrThrow({ where: { id: replacedId } });
    expect(old.beatId).toBe(w.beat.id);
    expect(old.startDate).toEqual(d(`${Y - 1}-07-01`));
    expect(old.endDate).toEqual(d(`${Y - 1}-07-01`)); // a one-day record is valid
    expect(old.status).toBe("ENDED");
    expect(old.endReason).toBe("REPLACED_SAME_DAY");
    expect(old.replacedByDeploymentId).toBe(newId);
    const nu = await db.deployment.findUniqueOrThrow({ where: { id: newId } });
    expect(nu.beatId).toBe(w.other.id);
    expect(nu.status).toBe("ACTIVE");
    expect(nu.endDate).toBeNull();
    expect(nu.replacedByDeploymentId).toBeNull();
  });

  it("readers that work by date see only the new deployment, so nobody is counted twice", async () => {
    const on = await db.$transaction((tx) => deploymentOn(tx, w.t.org.id, w.emp.id, d(`${Y - 1}-07-01`)));
    expect(on?.id).toBe(newId);
    const later = await db.$transaction((tx) => deploymentOn(tx, w.t.org.id, w.emp.id, d(`${Y}-03-01`)));
    expect(later?.id).toBe(newId);
    const emp = await db.employee.findUniqueOrThrow({ where: { id: w.emp.id } });
    expect(emp.currentBeatId).toBe(w.other.id);
    // The attendance list for the old site no longer shows this person; the new site does.
    const sheet = await supervisorToday(w.ops, `${Y}-03-01`);
    const names = (beatId: string) => (sheet.find((s) => s.beat.id === beatId)?.staff ?? []).map((s: { employeeId: string }) => s.employeeId);
    expect(names(w.beat.id)).not.toContain(w.emp.id);
    expect(names(w.other.id)).toContain(w.emp.id);
  });

  it("counts the person once against a site's strength (ended records are not active)", async () => {
    const actualOld = await db.deployment.count({ where: { organizationId: w.t.org.id, beatId: w.beat.id, status: "ACTIVE" } });
    const actualNew = await db.deployment.count({ where: { organizationId: w.t.org.id, beatId: w.other.id, status: "ACTIVE" } });
    expect(actualOld).toBe(1); // only the other guard
    expect(actualNew).toBe(1);
  });

  it("still lists the replaced record in the history, so it can be seen and explained", async () => {
    const all = await listDeployments(w.ops, {});
    const ids = all.map((x) => x.id);
    expect(ids).toContain(replacedId);
    expect(ids).toContain(newId);
    const active = await listDeployments(w.ops, { activeOnly: true });
    expect(active.map((x) => x.id)).not.toContain(replacedId);
  });

  it("does not change the usual path: a later start date ends the old record the day before, with no replacement link", async () => {
    await deployEmployee(w.ops, { employeeId: w.emp2.id, beatId: w.other.id, startDate: `${Y}-02-01`, shift: "DAY" });
    const first = await db.deployment.findFirstOrThrow({ where: { organizationId: w.t.org.id, employeeId: w.emp2.id, startDate: d(`${Y - 1}-07-01`) } });
    expect(first.endDate).toEqual(d(`${Y}-01-31`));
    expect(first.replacedByDeploymentId).toBeNull();
    expect(first.endReason).toBeNull();
  });

  it("is invisible to another company", async () => {
    const t2 = await isolatedOrg();
    const other = await attendanceActor(t2.org.id, "OPERATIONS", "g9x");
    const theirs = await listDeployments(other, {});
    expect(theirs.map((x) => x.id)).not.toContain(replacedId);
    expect(theirs.map((x) => x.id)).not.toContain(newId);
  });
});

describe("the location flag follows the posting that replaced the old one", () => {
  const day = `${Y - 1}-07-01`; // the day both guards are first posted to the first site
  let w: AttendanceWorld;

  beforeAll(async () => {
    w = await attendanceWorld(Y);
  });

  const record = async (world: AttendanceWorld, employeeId: string, beatId: string) => {
    await recordAttendance(world.ops, [{ employeeId, date: day, beatId, status: "PRESENT" }]);
    return db.workRegister.findFirstOrThrow({ where: { organizationId: world.t.org.id, employeeId, date: d(day) } });
  };
  const flagOf = async (id: string) => (await db.workRegister.findUniqueOrThrow({ where: { id } })).locationMismatch;
  // raised by one person, approved by another
  const relief = async (employeeId: string) =>
    approveMovement(another(w.ops), (await createMovement(w.ops, { employeeId, toBeatId: w.other.id, movementType: "RELIEF", movementDate: day, effectiveDate: day, endDate: day, reason: "Cover for one day" })).id);

  it("clears the flag when a one-day relief is approved for the guard's first posting day", async () => {
    const row = await record(w, w.emp.id, w.other.id);
    expect(row.locationMismatch).toBe(true);
    await relief(w.emp.id);
    expect(await flagOf(row.id)).toBe(false);
  });

  it("raises the flag on a day recorded at the site the relief took the guard away from", async () => {
    const row = await record(w, w.emp2.id, w.beat.id);
    expect(row.locationMismatch).toBe(false);
    await relief(w.emp2.id);
    expect(await flagOf(row.id)).toBe(true);
  });

  it("clears the exception when it is accepted as a relief on the first posting day", async () => {
    const fresh = await attendanceWorld(Y);
    const row = await record(fresh, fresh.emp.id, fresh.other.id);
    const after = await resolveMismatch(fresh.ops, { workRegisterId: row.id, action: "ACCEPT_AS_RELIEF", note: "Covered the other site" });
    expect(after?.locationMismatch).toBe(true); // only raised: the exception stays open until a different person approves
    const raised = await db.staffMovement.findFirstOrThrow({ where: { organizationId: fresh.t.org.id, employeeId: fresh.emp.id, status: "PENDING" } });
    await approveMovement(another(fresh.ops), raised.id);
    expect((await db.workRegister.findUniqueOrThrow({ where: { id: row.id } })).locationMismatch).toBe(false);
  });
});
