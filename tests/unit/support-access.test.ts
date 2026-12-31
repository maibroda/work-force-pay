import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS, can, type Permission, type Role } from "@/lib/auth/permissions";
import { canCtx } from "@/lib/hr-functions";
import {
  AREA_PERMISSIONS,
  BASE_PERMISSIONS,
  DEFAULT_HOURS,
  MAX_HOURS,
  MIN_REASON,
  SUPPORT_AREAS,
  grantPermissions,
  grantWindow,
  isLive,
  requestProblems,
  supportCtxRole,
} from "@/lib/support-access";

/**
 * Payroll controls P3 (docs/plans/payroll-controls-p3-break-glass-design.md): break-glass support access is READ-ONLY. These are the pure rules: which rights each named area opens, that none of
 * them can write, review, approve, pay, reconcile, reveal an identifier or download, the window of a grant, and what a request must say. Invented values only.
 */
const everyPermission = (): Permission[] => [...new Set(Object.values(ROLE_PERMISSIONS).flat())];
const days = (n: number) => n * 24 * 3600_000;

describe("what the named areas open", () => {
  it("are the six agreed areas", () => {
    expect([...SUPPORT_AREAS]).toEqual(["EMPLOYEES", "PAYROLL", "ATTENDANCE_INPUTS", "LEAVE", "SETTINGS", "AUDIT"]);
  });

  it("contain only view rights: nothing that writes, reviews, approves, locks, pays, reconciles, reveals, exports or downloads", () => {
    const all = [...BASE_PERMISSIONS, ...Object.values(AREA_PERMISSIONS).flat()];
    for (const p of all) {
      expect(p, `${p} must be a view right`).toMatch(/\.view$/);
      expect(p, `${p} must not be one of the sensitive or output rights`).not.toMatch(/(^|\.)(sensitive|manage|approve|run|lock|pay|payment|override|review|reconcile|reconciliation|waiver|reveal|export|download|apply|raise|post|create|edit|delete|report|controls)(\.|$)/);
    }
    for (const never of ["employee.sensitive", "document.sensitive", "reports.view", "payroll.controls.report", "payment.manage", "payroll.approve", "settings.manage", "users.manage"] as Permission[])
      expect(all, never).not.toContain(never);
  });

  it("every right in every area exists in the application (so a typo cannot silently open nothing)", () => {
    const known = new Set(everyPermission());
    for (const p of [...BASE_PERMISSIONS, ...Object.values(AREA_PERMISSIONS).flat()]) expect(known.has(p), p).toBe(true);
  });

  it("a grant opens exactly its areas' rights plus the base, and nothing for an area not granted", () => {
    const g = grantPermissions(["PAYROLL"]);
    for (const p of AREA_PERMISSIONS.PAYROLL) expect(g.has(p)).toBe(true);
    for (const p of BASE_PERMISSIONS) expect(g.has(p)).toBe(true);
    for (const p of AREA_PERMISSIONS.AUDIT) expect(g.has(p), p).toBe(false);
    for (const p of AREA_PERMISSIONS.LEAVE) expect(g.has(p), p).toBe(false);
  });

  it("an unknown area opens nothing", () => {
    expect(grantPermissions(["NOT_AN_AREA"]).size).toBe(BASE_PERMISSIONS.length);
  });
});

describe("the permission check during a support session", () => {
  const ctx = (areas: string[]) => ({ role: "AUDITOR" as const, supportGrant: { id: "g1", areas, endsAt: new Date(Date.now() + 3600_000).toISOString() } });

  it("allows the granted areas' rights only, even though the user's own role holds far more", () => {
    expect(canCtx(ctx(["PAYROLL"]), "payroll.view")).toBe(true);
    expect(canCtx(ctx(["PAYROLL"]), "audit.view")).toBe(false);
    expect(canCtx(ctx(["PAYROLL"]), "leave.view")).toBe(false);
    // the Auditor role itself holds these, the grant does not
    expect(can("AUDITOR", "employee.sensitive")).toBe(true);
    expect(canCtx(ctx(["EMPLOYEES"]), "employee.sensitive")).toBe(false);
  });

  it("refuses EVERY right in the application that is not a granted view right, for every combination of areas", () => {
    const allAreas = [...SUPPORT_AREAS] as string[];
    const everything = everyPermission();
    const opened = grantPermissions(allAreas);
    for (const p of everything) expect(canCtx(ctx(allAreas), p), p).toBe(opened.has(p));
    // and none of what it opens writes
    for (const p of opened) expect(p).toMatch(/\.view$/);
  });

  it("the role name a support session runs under holds nothing, and is in no table that lists real roles", () => {
    expect(Object.keys(ROLE_PERMISSIONS)).not.toContain(supportCtxRole);
    for (const p of everyPermission()) expect(can(supportCtxRole as unknown as Role, p), p).toBe(false);
  });

  it("without a grant the ordinary role rules apply, unchanged", () => {
    expect(canCtx({ role: "AUDITOR" }, "audit.view")).toBe(true);
    expect(canCtx({ role: "COMPANY_ADMIN" }, "payroll.approve")).toBe(true);
    expect(canCtx({ role: "SUPER_ADMIN" }, "payroll.approve")).toBe(true);
    expect(canCtx({ role: "AUDITOR" }, "payroll.approve")).toBe(false);
  });
});

describe("the window of a grant", () => {
  const t0 = new Date("2026-12-14T09:00:00Z");

  it("is four hours by default and at most twenty-four", () => {
    expect(DEFAULT_HOURS).toBe(4);
    expect(MAX_HOURS).toBe(24);
    expect(grantWindow(t0).endsAt.toISOString()).toBe("2026-12-14T13:00:00.000Z");
    expect(grantWindow(t0, 24).endsAt.toISOString()).toBe("2026-12-15T09:00:00.000Z");
    expect(() => grantWindow(t0, 25)).toThrow(/between 1 and 24/);
    expect(() => grantWindow(t0, 0)).toThrow(/between 1 and 24/);
    expect(() => grantWindow(t0, 1.5)).toThrow(/whole number of hours/);
  });

  it("is live from its start to its end, and no longer once closed", () => {
    const g = { status: "ACTIVE", startsAt: t0, endsAt: new Date(t0.getTime() + 4 * 3600_000), closedAt: null };
    expect(isLive(g, t0)).toBe(true);
    expect(isLive(g, new Date(t0.getTime() + 3 * 3600_000))).toBe(true);
    expect(isLive(g, new Date(t0.getTime() - 1))).toBe(false);
    expect(isLive(g, new Date(t0.getTime() + 4 * 3600_000))).toBe(false); // the end itself is outside
    expect(isLive({ ...g, closedAt: t0 }, t0)).toBe(false);
    for (const status of ["REQUESTED", "DECLINED", "REVOKED", "ENDED_EARLY"]) expect(isLive({ ...g, status }, t0), status).toBe(false);
    expect(isLive({ ...g, startsAt: null, endsAt: null }, t0)).toBe(false);
    expect(days(1)).toBe(86_400_000);
  });
});

describe("what a request must say", () => {
  const ok = { areas: ["PAYROLL"], hours: 4, reason: "A payroll total does not match what the owner sees; checking the run." };

  it("accepts a complete request", () => {
    expect(requestProblems(ok)).toEqual([]);
  });

  it("needs at least one real area, a whole number of hours from 1 to 24, and a written reason", () => {
    expect(requestProblems({ ...ok, areas: [] })).toEqual([expect.stringMatching(/at least one area/i)]);
    expect(requestProblems({ ...ok, areas: ["NOPE"] })).toEqual([expect.stringMatching(/not a known area/i)]);
    expect(requestProblems({ ...ok, hours: 25 })).toEqual([expect.stringMatching(/between 1 and 24/)]);
    expect(requestProblems({ ...ok, hours: 0 })).toEqual([expect.stringMatching(/between 1 and 24/)]);
    expect(requestProblems({ ...ok, hours: 2.5 })).toEqual([expect.stringMatching(/whole number of hours/)]);
    expect(requestProblems({ ...ok, reason: "   short   " })).toEqual([expect.stringMatching(new RegExp(`at least ${MIN_REASON}`))]);
    expect(requestProblems({ areas: [], hours: 99, reason: "" }).length).toBe(3);
  });

  it("does not accept the same area twice", () => {
    expect(requestProblems({ ...ok, areas: ["PAYROLL", "PAYROLL"] })).toEqual([expect.stringMatching(/twice/i)]);
  });
});
