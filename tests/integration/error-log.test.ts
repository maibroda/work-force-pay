import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { act } from "@/app/actions/_run";
import { BusinessError } from "@/server/services/_base";
import { ForbiddenError } from "@/lib/auth/permissions";
import { entryFor } from "@/lib/error-log";
import { listErrorLog, recordError } from "@/server/services/error-log";
import { isolatedOrg } from "../helpers";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
const sess = vi.hoisted(() => ({ ctx: null as Ctx | null }));
vi.mock("@/lib/auth/session", async (orig) => {
  const real = await orig<typeof import("@/lib/auth/session")>();
  const { canCtx } = await import("@/lib/hr-functions");
  const { ForbiddenError } = await import("@/lib/auth/permissions");
  return {
    ...real,
    requireAction: async (permission?: Parameters<typeof canCtx>[1]) => {
      if (!sess.ctx) throw new ForbiddenError("signed-in");
      if (permission && !canCtx(sess.ctx, permission)) throw new ForbiddenError(permission);
      return sess.ctx;
    },
  };
});
beforeEach(() => {
  sess.ctx = null;
});

/**
 * THE ERROR LOG (docs/plans/error-log.md). A server action that fails for a signed-in person leaves one counted row (per person, per wording, per day) that holds no free text; a success leaves nothing;
 * recording can never change what the action returns; administrators read it, scoped to their own company. Invented data only.
 */

const asAdmin = async () => {
  const t = await isolatedOrg();
  sess.ctx = t.ctx("COMPANY_ADMIN");
  return t;
};
const failWith = (msg: string) =>
  act(undefined, async () => {
    throw new BusinessError(msg);
  }, [], {}, "payroll.ts");

describe("a failed action leaves a counted row", () => {
  it("records one row with the kind, code, title, source and no message", async () => {
    const t = await asAdmin();
    const r = await failWith('Employee "Ada Obi" EMP-00123 was not found.');
    expect(r.ok).toBe(false);
    const list = await db.errorLog.findMany({ where: { organizationId: t.org.id } });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ kind: "BUSINESS", code: "NOT_FOUND", title: "Not found", userId: sess.ctx!.userId, source: "payroll.ts", count: 1 });
    expect(JSON.stringify(list[0])).not.toMatch(/Ada|Obi|EMP-00123/);
  });
  it("the same wording again the same day adds to the count; numbers and names do not make a new row", async () => {
    const t = await asAdmin();
    await failWith('Employee "Ada Obi" EMP-00123 was not found.');
    await failWith('Employee "Tunde Bello" EMP-00987 was not found.');
    await failWith('Employee "X" EMP-1 was not found.');
    const list = await db.errorLog.findMany({ where: { organizationId: t.org.id } });
    expect(list).toHaveLength(1);
    expect(list[0].count).toBe(3);
    expect(list[0].lastSeenAt.getTime()).toBeGreaterThanOrEqual(list[0].firstSeenAt.getTime());
  });
  it("a different wording, or a different person, is a different row", async () => {
    const t = await asAdmin();
    await failWith("The payroll is locked.");
    await failWith("The payroll is approved.");
    sess.ctx = t.ctx("PAYROLL_ADMIN");
    await failWith("The payroll is locked.");
    expect(await db.errorLog.count({ where: { organizationId: t.org.id } })).toBe(3);
  });
  it("the same wording on another day is another row", async () => {
    const t = await asAdmin();
    await failWith("The payroll is locked.");
    await db.errorLog.updateMany({ where: { organizationId: t.org.id }, data: { day: new Date(Date.now() - 86400000 - (Date.now() % 86400000)) } });
    await failWith("The payroll is locked.");
    const list = await db.errorLog.findMany({ where: { organizationId: t.org.id } });
    expect(list).toHaveLength(2);
    expect(list.map((r) => r.count)).toEqual([1, 1]);
    // the new failure is filed under TODAY (UTC), the old one under yesterday
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    expect(list.map((r) => r.day.toISOString().slice(0, 10)).sort()).toEqual([yesterday, today].sort());
  });
  it("a refusal raised inside the action by a service (after sign-in) is recorded as a permission problem", async () => {
    const t = await asAdmin();
    const r = await act(undefined, async () => {
      throw new ForbiddenError("payroll.approve");
    });
    expect(r.ok).toBe(false);
    const list = await db.errorLog.findMany({ where: { organizationId: t.org.id } });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ kind: "PERMISSION", code: "PERMISSION_DENIED" });
  });
  it("bad input, a duplicate and an unexpected fault are recorded with their kinds, the fault without its message", async () => {
    const t = await asAdmin();
    await act(undefined, async () => {
      z.object({ name: z.string() }).parse({});
    });
    await act(undefined, async () => {
      throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed on accountNumber 0123456789", { code: "P2002", clientVersion: "test" });
    });
    await act(undefined, async () => {
      throw new TypeError("secret detail 0123456789");
    });
    const list = await db.errorLog.findMany({ where: { organizationId: t.org.id } });
    expect(list.map((r) => r.kind).sort()).toEqual(["DUPLICATE", "INPUT", "UNEXPECTED"]);
    expect(list.find((r) => r.kind === "UNEXPECTED")?.detail).toBe("TypeError");
    expect(list.find((r) => r.kind === "DUPLICATE")).toMatchObject({ code: "ALREADY_EXISTS", detail: null });
    expect(JSON.stringify(list)).not.toMatch(/0123456789|secret|accountNumber/);
  });
  it("two different unexpected faults are two rows (told apart by their real wording, not the generic text the person sees)", async () => {
    const t = await asAdmin();
    await act(undefined, async () => {
      throw new TypeError("first thing broke");
    });
    await act(undefined, async () => {
      throw new RangeError("a different thing broke");
    });
    const list = await db.errorLog.findMany({ where: { organizationId: t.org.id } });
    expect(list).toHaveLength(2);
    expect(new Set(list.map((r) => r.fingerprint)).size).toBe(2);
    expect(list.map((r) => r.detail).sort()).toEqual(["RangeError", "TypeError"]);
  });
  it("a success records nothing", async () => {
    const t = await asAdmin();
    const r = await act(undefined, async () => ({ message: "done" }));
    expect(r.ok).toBe(true);
    expect(await db.errorLog.count({ where: { organizationId: t.org.id } })).toBe(0);
  });
  it("nobody signed in, or refused at the gate, is not recorded", async () => {
    const t = await asAdmin();
    sess.ctx = null;
    const r = await act("payroll.run", async () => undefined);
    expect(r.ok).toBe(false);
    sess.ctx = t.ctx("AUDITOR");
    const r2 = await act("payroll.run", async () => undefined);
    expect(r2.ok).toBe(false);
    expect(await db.errorLog.count({ where: { organizationId: t.org.id } })).toBe(0);
  });
});

describe("recording can never change the result", () => {
  it("the action returns exactly what it would have when the table cannot be written", async () => {
    await asAdmin();
    const before = await failWith("Payroll period not found.");
    const spy = vi.spyOn(db.errorLog, "upsert").mockRejectedValue(new Error("table is gone"));
    const during = await failWith("Payroll period not found.");
    spy.mockRestore();
    expect(during).toEqual(before);
  });
  it("recordError itself never throws", async () => {
    const t = await asAdmin();
    const spy = vi.spyOn(db.errorLog, "upsert").mockRejectedValue(new Error("down"));
    await expect(recordError(sess.ctx!, entryFor({ message: "m", problem: null }))).resolves.toBeUndefined();
    spy.mockRestore();
    expect(t.org.id).toBeTruthy();
  });
});

describe("who reads it, and whose rows", () => {
  it("administrators and auditors read their own company's rows with the person's name", async () => {
    const t = await asAdmin();
    await failWith("The payroll is locked.");
    const list = await listErrorLog(t.ctx("AUDITOR"), { days: 30 });
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).toMatchObject({ kind: "BUSINESS", count: 1 });
    expect(list.totalFailures).toBe(1);
    expect(typeof list.rows[0].userName).toBe("string");
  });
  it("someone without audit.view is refused", async () => {
    const t = await asAdmin();
    for (const role of ["SUPERVISOR", "EMPLOYEE", "OPERATIONS"] as const) await expect(listErrorLog(t.ctx(role), { days: 30 })).rejects.toThrow();
  });
  it("another company never sees these rows", async () => {
    const a = await asAdmin();
    await failWith("The payroll is locked.");
    const b = await isolatedOrg();
    expect((await listErrorLog(b.ctx("COMPANY_ADMIN"), { days: 30 })).rows).toHaveLength(0);
    expect((await listErrorLog(a.ctx("COMPANY_ADMIN"), { days: 30 })).rows).toHaveLength(1);
  });
  it("rows older than the window are not listed but are never deleted", async () => {
    const t = await asAdmin();
    await failWith("The payroll is locked.");
    await db.errorLog.updateMany({ where: { organizationId: t.org.id }, data: { lastSeenAt: new Date(Date.now() - 40 * 86400000) } });
    expect((await listErrorLog(t.ctx("COMPANY_ADMIN"), { days: 30 })).rows).toHaveLength(0);
    expect((await listErrorLog(t.ctx("COMPANY_ADMIN"), { days: 90 })).rows).toHaveLength(1);
    expect(await db.errorLog.count({ where: { organizationId: t.org.id } })).toBe(1);
  });
});

describe("the table refuses bad rows and touches nothing else", () => {
  it("a count below 1 or an unknown kind is refused by the database", async () => {
    const t = await isolatedOrg();
    const base = { organizationId: t.org.id, userId: "u", day: new Date("2026-01-01"), code: "X", title: "x", fingerprint: "f" };
    await expect(db.errorLog.create({ data: { ...base, kind: "BUSINESS", count: 0 } })).rejects.toThrow();
    await expect(db.errorLog.create({ data: { ...base, kind: "BOGUS", fingerprint: "g" } })).rejects.toThrow();
  });
  it("recording a failure does not write to the audit log or any other table", async () => {
    const t = await asAdmin();
    const before = [await db.auditLog.count({ where: { organizationId: t.org.id } }), await db.employee.count({ where: { organizationId: t.org.id } }), await db.payrollRun.count({ where: { organizationId: t.org.id } })];
    await failWith("The payroll is locked.");
    expect([await db.auditLog.count({ where: { organizationId: t.org.id } }), await db.employee.count({ where: { organizationId: t.org.id } }), await db.payrollRun.count({ where: { organizationId: t.org.id } })]).toEqual(before);
  });
});
