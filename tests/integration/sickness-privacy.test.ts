import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { cancelSickSpell, decideSickSpell, listMedicalCertificates, listSickSpells, mySickLeave, recordSickSpell, recordSickSpellFromCertificate, sickLeaveBalance } from "@/server/services/sick-leave";
import { compileEmployeeData } from "@/server/services/data-requests";
import { sensitiveAccessLog } from "@/server/services/sensitive-access";
import { isolatedOrg, uid } from "../helpers";

/**
 * Legal governance, PIECE G5 (docs/plans/legal-governance-g5-explain-back.md; the founder's choices of 2026-12-03): privacy hardening for P7, sickness data. Opening someone else's sickness records is logged BY THE RECORD (a reference and a count, never the person), a refused
 * attempt is logged the same way, the person's own data export includes their sickness spells (facts only), and "My leave" never shows an HR person other people's sickness. A spell holds dates, working days and a certificate's id: never a diagnosis.
 * Every company, person and note here is invented. Calendar: 2043-06-01 is a Monday.
 */
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

async function world() {
  const t = await isolatedOrg();
  await db.leavePolicy.upsert({ where: { organizationId: t.org.id }, create: { organizationId: t.org.id, sickDaysPerYear: 5 }, update: { sickDaysPerYear: 5 } });
  const actor = async (role: Ctx["role"], n = 1, employeeId: string | null = null): Promise<Ctx> => {
    const u = await db.user.create({ data: { organizationId: t.org.id, email: `${role.toLowerCase()}${n}.${uid()}@priv.test`.toLowerCase(), name: `${role} ${n}`, role, passwordHash: "x", employeeId } });
    return { userId: u.id, orgId: t.org.id, role, name: u.name, email: u.email, employeeId };
  };
  const person = async (label: string) => {
    const e = await db.employee.create({ data: { organizationId: t.org.id, employeeNumber: `PV-${uid()}`, firstName: "Pv", lastName: `${label}${uid()}`, employmentDate: day("2020-01-01"), categoryId: t.guardId } });
    await db.employeeCompensationType.create({ data: { organizationId: t.org.id, employeeId: e.id, type: "HOURLY", effectiveFrom: day("2020-01-01"), reason: "test", status: "APPROVED", proposedBy: "t", proposedByUserId: "t", decidedBy: "t", decidedByUserId: "t2" } });
    return e;
  };
  const medType = await db.employeeDocumentType.create({ data: { organizationId: t.org.id, category: "MEDICAL", code: "SICK_NOTE", name: "Sickness certificate", sensitive: true, standard: false } });
  const doc = (employeeId: string) => db.employeeDocument.create({ data: { organizationId: t.org.id, employeeId, documentType: "MEDICAL_CERTIFICATE", fileReference: `ref-${uid()}`, uploadedBy: "t", typeId: medType.id } });
  /** A spell put in directly, with its certificate. */
  const spell = async (employeeId: string, over: { status?: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED"; start?: string; end?: string; decisionNote?: string; recordedByUserId?: string } = {}) => {
    const cert = await doc(employeeId);
    return db.sickSpell.create({
      data: {
        organizationId: t.org.id, employeeId, cycleStart: day("2043-01-01"), cycleEnd: day("2043-12-31"), startDate: day(over.start ?? "2043-06-01"), endDate: day(over.end ?? "2043-06-02"), workingDays: 2, certificateDocumentId: cert.id, status: over.status ?? "PENDING",
        recordedBy: "Recorder", recordedByUserId: over.recordedByUserId ?? "recorder-id", decisionNote: over.decisionNote ?? null,
      },
    });
  };
  const views = (userId: string) => db.auditLog.findMany({ where: { organizationId: t.org.id, userId, action: "SENSITIVE_VIEW", newValue: { path: ["kind"], equals: "SICKNESS" } }, orderBy: { createdAt: "asc" } });
  const refusals = (userId: string) => db.auditLog.findMany({ where: { organizationId: t.org.id, userId, action: "SICKNESS_ACCESS_REFUSED" }, orderBy: { createdAt: "asc" } });
  return { t, actor, person, doc, spell, views, refusals };
}

describe("opening someone else's sickness records is logged by the record, never by the person", () => {
  it("logs HR opening the list of spells with a reference and a count, names no employee, and counts a repeat within ten minutes once", async () => {
    const w = await world();
    const hr = await w.actor("HR_ADMIN");
    const a = await w.person("A");
    const b = await w.person("B");
    await w.spell(a.id);
    await w.spell(b.id, { start: "2043-07-06", end: "2043-07-07" });
    expect(await listSickSpells(hr)).toHaveLength(2);
    const rows = await w.views(hr.userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entity: "SensitiveList", entityId: "sickness-spells" });
    expect(rows[0].newValue).toMatchObject({ kind: "SICKNESS", count: 2 });
    const text = JSON.stringify(rows[0]);
    for (const e of [a, b]) for (const s of [e.id, e.employeeNumber, e.lastName]) expect(text).not.toContain(s);
    // the list filtered to one person is the same record of access: it does not name the person either, and a repeat within ten minutes is not a new entry
    await listSickSpells(hr, { employeeId: a.id });
    await listSickSpells(hr);
    expect(await w.views(hr.userId)).toHaveLength(1);
  });

  it("logs HR opening the list of medical certificates and a person's balance of sick days, again by reference and never by the person", async () => {
    const w = await world();
    const hr = await w.actor("HR_ADMIN");
    const a = await w.person("A");
    await w.doc(a.id);
    await listMedicalCertificates(hr);
    await sickLeaveBalance(hr, a.id);
    const rows = await w.views(hr.userId);
    expect(rows.map((r) => r.entityId).sort()).toEqual(["medical-certificates", "sickness-balance"]);
    for (const r of rows) for (const s of [a.id, a.employeeNumber, a.lastName]) expect(JSON.stringify(r)).not.toContain(s);
  });

  it("does not log a person reading their own sickness, nor My leave", async () => {
    const w = await world();
    const a = await w.person("A");
    await w.spell(a.id);
    const own = await w.actor("EMPLOYEE", 1, a.id);
    expect(await listSickSpells(own)).toHaveLength(1);
    await listMedicalCertificates(own);
    await sickLeaveBalance(own, a.id);
    const mine = await mySickLeave(own);
    expect(mine?.spells).toHaveLength(1);
    expect(await w.views(own.userId)).toHaveLength(0);
  });

  it("My leave shows an HR person only their own sickness (not the company's) and logs nothing, though HR may read the company's elsewhere", async () => {
    const w = await world();
    const hrPerson = await w.person("HrPerson");
    const other = await w.person("Other");
    await w.spell(hrPerson.id);
    await w.spell(other.id, { start: "2043-07-06", end: "2043-07-07" });
    const otherCert = await w.doc(other.id);
    const hr = await w.actor("HR_ADMIN", 1, hrPerson.id);
    const mine = await mySickLeave(hr);
    expect(mine?.show).toBe(true);
    expect(mine?.spells.map((s) => s.employeeId)).toEqual([hrPerson.id]);
    expect(mine?.certificates.map((c) => c.id)).not.toContain(otherCert.id);
    expect(mine?.certificates.every((c) => c.employeeId === hrPerson.id)).toBe(true);
    expect(await w.views(hr.userId)).toHaveLength(0);
    // the company's, read as HR, is still available and is logged
    expect((await listSickSpells(hr)).length).toBe(2);
    expect(await w.views(hr.userId)).toHaveLength(1);
  });
});

describe("a refused attempt at sickness records is logged, still refused as before, and names no person", () => {
  it("logs a person recording a spell for someone else, deciding one, taking a certificate for a spell, and cancelling someone else's pending spell", async () => {
    const w = await world();
    const a = await w.person("A");
    const b = await w.person("B");
    const pending = await w.spell(a.id);
    const cert = await w.doc(a.id);
    const intruder = await w.actor("EMPLOYEE", 1, b.id);
    await expect(recordSickSpell(intruder, { employeeId: a.id, startDate: "2043-08-03", endDate: "2043-08-04", certificateDocumentId: cert.id })).rejects.toThrow(/permission/);
    await expect(decideSickSpell(intruder, pending.id, "APPROVED")).rejects.toThrow(/permission/);
    await expect(recordSickSpellFromCertificate(intruder, { certificateDocumentId: cert.id, startDate: "2043-08-03", endDate: "2043-08-04" })).rejects.toThrow(/permission/);
    await expect(cancelSickSpell(intruder, pending.id)).rejects.toThrow(/Only the person who recorded/);
    const rows = await w.refusals(intruder.userId);
    expect(rows.map((r) => (r.newValue as { operation: string }).operation).sort()).toEqual(["cancel", "certificate", "decide", "record"]);
    // an id of a spell, never a person
    const text = JSON.stringify(rows);
    for (const e of [a, b]) for (const s of [e.id, e.employeeNumber, e.lastName]) expect(text).not.toContain(s);
    expect(text).not.toContain("2043-08");
    // nothing was changed by the refused attempts
    expect((await db.sickSpell.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe("PENDING");
  });

  it("logs someone reading another person's balance, as 'not found' to them and a refusal in the log", async () => {
    const w = await world();
    const a = await w.person("A");
    const b = await w.person("B");
    const intruder = await w.actor("SUPERVISOR", 1, b.id);
    await expect(sickLeaveBalance(intruder, a.id)).rejects.toThrow(/Employee not found/);
    const rows = await w.refusals(intruder.userId);
    expect(rows).toHaveLength(1);
    expect(rows[0].newValue).toMatchObject({ operation: "balance" });
    expect(JSON.stringify(rows[0])).not.toContain(a.id);
  });

  it("counts the same refusal repeated within ten minutes once", async () => {
    const w = await world();
    const a = await w.person("A");
    const pending = await w.spell(a.id);
    const intruder = await w.actor("EMPLOYEE", 1, (await w.person("B")).id);
    for (let i = 0; i < 3; i++) await expect(decideSickSpell(intruder, pending.id, "APPROVED")).rejects.toThrow(/permission/);
    expect(await w.refusals(intruder.userId)).toHaveLength(1);
  });

  it("does not log a spell that is not found (another company's, or none) as a refusal, and never changes what HR may do", async () => {
    const w = await world();
    const other = await world();
    const stranger = await other.person("Stranger");
    const theirs = await other.spell(stranger.id);
    const hr = await w.actor("HR_ADMIN");
    await expect(decideSickSpell(hr, theirs.id, "APPROVED")).rejects.toThrow(/not found/i);
    expect(await w.refusals(hr.userId)).toHaveLength(0);
    // HR approving a spell someone else recorded still works
    const a = await w.person("A");
    const own = await w.spell(a.id);
    await expect(decideSickSpell(hr, own.id, "APPROVED")).resolves.toMatchObject({ status: "APPROVED" });
  });
});

describe("the record of access shows these, by reference, to the people who may read it", () => {
  it("lists the openings as a reference or a count (no employee) and the refused attempts with what was tried", async () => {
    const w = await world();
    const a = await w.person("A");
    const pending = await w.spell(a.id);
    await w.spell((await w.person("B")).id, { start: "2043-07-06", end: "2043-07-07" });
    const hr = await w.actor("HR_ADMIN");
    const auditor = await w.actor("AUDITOR");
    const intruder = await w.actor("EMPLOYEE", 1, (await w.person("C")).id);
    await listSickSpells(hr);
    await expect(decideSickSpell(intruder, pending.id, "APPROVED")).rejects.toThrow(/permission/);
    const log = await sensitiveAccessLog(auditor);
    const read = log.entries.find((e) => e.kind === "SICKNESS");
    expect(read).toMatchObject({ userId: hr.userId, employee: null, employeeId: null, ref: "sickness-spells", count: 2 });
    expect(log.refusals).toHaveLength(1);
    expect(log.refusals[0]).toMatchObject({ userId: intruder.userId, operation: "decide" });
    const text = JSON.stringify(log.entries) + JSON.stringify(log.refusals);
    for (const s of [a.id, a.employeeNumber, a.lastName]) expect(text).not.toContain(s);
    // only people who may read the audit log
    await expect(sensitiveAccessLog(await w.actor("EMPLOYEE", 2))).rejects.toThrow(/permission/);
  });
});

describe("the person's own data export includes their sickness, as facts only", () => {
  it("lists their spells with dates, working days, status and the certificate's reference; never the words HR typed, and says so", async () => {
    const w = await world();
    const a = await w.person("A");
    const other = await w.person("Other");
    const approved = await w.spell(a.id, { status: "REJECTED", decisionNote: "SECRET-WORDS about the rejection" });
    await w.spell(other.id, { start: "2043-08-03", end: "2043-08-04" });
    const out = await compileEmployeeData(w.t.org.id, a.id);
    const sec = out.sections.sickness;
    expect(sec.title).toMatch(/sick/i);
    expect(sec.records).toHaveLength(1);
    expect(sec.records[0]).toMatchObject({ from: "2043-06-01", to: "2043-06-02", workingDays: 2, certificate: approved.certificateDocumentId });
    expect(JSON.stringify(sec.records[0])).not.toContain("SECRET-WORDS");
    expect(JSON.stringify(out.sections)).not.toContain("2043-08-03"); // someone else's spell
    expect(out.withheld.join(" ")).toMatch(/sick/i);
  });
});

describe("what the audit log holds about a spell", () => {
  it("is ids, dates and numbers: never the words of a rejection", async () => {
    const w = await world();
    const a = await w.person("A");
    const hr = await w.actor("HR_ADMIN");
    const s = await w.spell(a.id);
    await decideSickSpell(hr, s.id, "REJECTED", "SECRET-NOTE reason in words");
    const log = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, entity: "SickSpell" } });
    expect(log.length).toBeGreaterThan(0);
    expect(JSON.stringify(log)).not.toContain("SECRET-NOTE");
  });
});
