import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { act } from "@/app/actions/_run";
import { BusinessError } from "@/server/services/_base";
import { ForbiddenError } from "@/lib/auth/permissions";
import { isolatedOrg } from "../helpers";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
const sess = vi.hoisted(() => ({ ctx: null as Ctx | null }));
// requireAction is replaced by its two essential checks (signed in; holds the permission) so that what is under test here is what act() does with the outcome, not the session plumbing.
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
 * STRUCTURED ERRORS (docs/plans/structured-errors.md). What a server action hands back on failure now also carries a PROBLEM (code, title, cause, next step, and a fix link where one exists). The
 * message, and the decision whether the action may run at all, are exactly as before. Invented data only.
 */
const asAdmin = async () => {
  const t = await isolatedOrg();
  sess.ctx = t.ctx("COMPANY_ADMIN");
  return t;
};

describe("what a failed action returns", () => {
  it("keeps the message unchanged and adds the problem for a common wording", async () => {
    await asAdmin();
    const r = await act(undefined, async () => {
      throw new BusinessError("Employee not found.");
    });
    expect(r.ok).toBe(false);
    expect(r.error).toBe("Employee not found.");
    expect(r.problem).toMatchObject({ code: "NOT_FOUND", title: "Employee not found" });
  });

  it("an error thrown with its own problem returns that problem, with the fix link", async () => {
    await asAdmin();
    const r = await act(undefined, async () => {
      throw new BusinessError("No payroll rule is configured for this payroll date.", { code: "RULE_MISSING", title: "No payroll rule", fixPath: "/settings/payroll-rules", fixLabel: "Open Payroll rules" });
    });
    expect(r.error).toBe("No payroll rule is configured for this payroll date.");
    expect(r.problem).toMatchObject({ code: "RULE_MISSING", fixPath: "/settings/payroll-rules" });
  });

  it("the problem an error was thrown with beats what its wording would have suggested", async () => {
    await asAdmin();
    const r = await act(undefined, async () => {
      throw new BusinessError("Payroll period not found.", { code: "PERIOD_GONE", title: "That period was deleted" });
    });
    expect(r.problem).toMatchObject({ code: "PERIOD_GONE", title: "That period was deleted" });
  });

  it("a message nobody has classified comes back as plain text with no problem", async () => {
    await asAdmin();
    const r = await act(undefined, async () => {
      throw new BusinessError("Something quite particular about this one contract that we have not classified, with a figure of 1,234.56 in it.");
    });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/particular/);
    expect(r.problem).toBeUndefined();
  });

  it("a person without the permission is refused exactly as before, with a clear problem and nothing run", async () => {
    const t = await isolatedOrg();
    sess.ctx = t.ctx("EMPLOYEE");
    let ran = false;
    const r = await act("settings.manage", async () => {
      ran = true;
    });
    expect(ran).toBe(false);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/do not have permission/);
    expect(r.problem).toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("not being signed in is still a refusal, and does not run the action", async () => {
    sess.ctx = null;
    let ran = false;
    const r = await act(undefined, async () => {
      ran = true;
    });
    expect(ran).toBe(false);
    expect(r).toMatchObject({ ok: false, problem: { code: "PERMISSION_DENIED" } });
  });

  it("a validation failure names the fields and is marked as an input problem", async () => {
    await asAdmin();
    const r = await act(undefined, async () => {
      z.object({ amount: z.number().positive() }).parse({ amount: -1 });
    });
    expect(r.error).toMatch(/^amount:/);
    expect(r.problem).toMatchObject({ code: "INPUT_INVALID" });
  });

  it("a duplicate is marked as one", async () => {
    const t = await asAdmin();
    const r = await act(undefined, async () => {
      await db.department.create({ data: { organizationId: t.org.id, code: "DUPX", name: "Dup" } });
      await db.department.create({ data: { organizationId: t.org.id, code: "DUPX", name: "Dup" } });
    });
    expect(r.error).toBe("A record with the same unique value already exists.");
    expect(r.problem).toMatchObject({ code: "ALREADY_EXISTS" });
  });

  it("an unexpected fault says try again, and reveals nothing of what failed", async () => {
    await asAdmin();
    const r = await act(undefined, async () => {
      throw new Error("connect ECONNREFUSED 10.0.0.5:5432 password=hunter2");
    });
    expect(r.error).toBe("Something went wrong. This has been logged for investigation.");
    expect(r.problem).toMatchObject({ code: "UNEXPECTED", retry: true });
    expect(JSON.stringify(r)).not.toMatch(/ECONNREFUSED|hunter2|10\.0\.0\.5/);
  });

  it("a successful action is unchanged and carries no problem", async () => {
    await asAdmin();
    const r = await act(undefined, async () => ({ message: "Done it." }));
    expect(r).toEqual({ ok: true, message: "Done it." });
  });

  it("a ForbiddenError thrown from inside the action is still a refusal", async () => {
    await asAdmin();
    const r = await act(undefined, async () => {
      throw new ForbiddenError("payroll.approve");
    });
    expect(r).toMatchObject({ ok: false, problem: { code: "PERMISSION_DENIED" } });
    expect(r.error).toMatch(/payroll\.approve/);
  });
});
