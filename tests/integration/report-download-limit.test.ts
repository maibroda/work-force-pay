import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { reportDownloadLimiter } from "@/lib/rate-limit";
import { GET } from "@/app/api/reports/[type]/route";
import { isolatedOrg } from "../helpers";

vi.mock("server-only", () => ({}));
const sess = vi.hoisted(() => ({ ctx: null as Ctx | null, twoFactor: "OK" as string }));
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/session")>()), getSession: async () => sess.ctx }));
vi.mock("@/lib/auth/two-factor-gate", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/two-factor-gate")>()), twoFactorStateFor: async () => ({ state: sess.twoFactor }) }));
beforeEach(() => {
  sess.ctx = null;
  sess.twoFactor = "OK";
  reportDownloadLimiter.reset();
});

/**
 * HR analytics, PIECE A8 (the founder's choice of 2026-12-03): the general report download (payroll register, bank schedule, audit export, the analytics files and every other report) allows one person
 * 10 downloads in 5 minutes, like the CRM exports. A refused call is not recorded as an export and does not use up the allowance; a person who is not allowed the report, or who has no two-factor sign-in,
 * is refused before the allowance is looked at, so the limit can never be used to learn anything. Invented data only.
 */
const call = (type: string, qs = "") => GET(new Request(`http://localhost/api/reports/${type}${qs}`), { params: Promise.resolve({ type }) });
const exports_ = (orgId: string) => db.auditLog.count({ where: { organizationId: orgId, action: "REPORT_EXPORT" } });

describe("the general report download is limited per person", () => {
  it("is 10 downloads in 5 minutes", () => {
    expect(reportDownloadLimiter.limit).toBe(10);
    expect(reportDownloadLimiter.windowMs).toBe(5 * 60_000);
  });

  it("serves ten downloads, refuses the eleventh with a wait time, and records only the ten", async () => {
    const t = await isolatedOrg();
    sess.ctx = t.ctx("COMPANY_ADMIN");
    for (let i = 1; i <= 10; i++) expect((await call("analytics-scorecard", "?month=2026-10")).status, `download ${i}`).toBe(200);
    const eleventh = await call("analytics-scorecard", "?month=2026-10");
    expect(eleventh.status).toBe(429);
    expect(Number(eleventh.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(((await eleventh.json()) as { error: string }).error).toMatch(/Too many requests/);
    expect(await exports_(t.org.id)).toBe(10);
  });

  it("counts every kind of report and every format together", async () => {
    const t = await isolatedOrg();
    sess.ctx = t.ctx("COMPANY_ADMIN");
    for (const [type, qs] of [["analytics-scorecard", "?month=2026-10&format=pdf"], ["analytics-executive", "?month=2026-10"], ["payroll-register", ""], ["audit", ""], ["bank", ""]] as const) {
      await call(type, qs);
      await call(type, qs);
    }
    expect((await call("analytics-executive", "?month=2026-10")).status).toBe(429);
  });

  it("is per person: one person using up the allowance does not stop another, even in the same company", async () => {
    const t = await isolatedOrg();
    sess.ctx = t.ctx("COMPANY_ADMIN", null, 1);
    for (let i = 0; i < 10; i++) await call("analytics-scorecard", "?month=2026-10");
    expect((await call("analytics-scorecard", "?month=2026-10")).status).toBe(429);
    const other = await db.user.create({ data: { organizationId: t.org.id, email: `fin-${Date.now()}@a8.test`, name: "Other Person", role: "FINANCE", passwordHash: "x" } });
    sess.ctx = { userId: other.id, orgId: t.org.id, role: "FINANCE", name: other.name, email: other.email, employeeId: null };
    expect((await call("analytics-scorecard", "?month=2026-10")).status).toBe(200);
  });

  it("a call refused before the limit (no right, no two-factor sign-in, unknown report) does not use up the allowance", async () => {
    const t = await isolatedOrg();
    // a role without the right: refused 403 again and again, never 429, and it leaves nothing behind
    sess.ctx = t.ctx("EMPLOYEE");
    for (let i = 0; i < 15; i++) expect((await call("analytics-scorecard", "?month=2026-10")).status).toBe(403);
    // no two-factor sign-in: refused 403 before the limit
    sess.ctx = t.ctx("COMPANY_ADMIN");
    sess.twoFactor = "BLOCKED";
    for (let i = 0; i < 15; i++) expect((await call("analytics-scorecard", "?month=2026-10")).status).toBe(403);
    sess.twoFactor = "OK";
    // an unknown report is refused before the limit
    for (let i = 0; i < 15; i++) expect((await call("no-such-report")).status).toBe(404);
    // the person still has their full ten
    for (let i = 1; i <= 10; i++) expect((await call("analytics-scorecard", "?month=2026-10")).status, `download ${i}`).toBe(200);
    expect(await exports_(t.org.id)).toBe(10);
  });

  it("a person who is not signed in is refused 401, not counted", async () => {
    sess.ctx = null;
    for (let i = 0; i < 15; i++) expect((await call("analytics-scorecard", "?month=2026-10")).status).toBe(401);
    expect(reportDownloadLimiter.size()).toBe(0);
  });
});
