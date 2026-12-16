import "server-only";
import { revalidatePath } from "next/cache";
import * as Sentry from "@sentry/nextjs";
import { ZodError } from "zod";
import { Prisma } from "@prisma/client";
import type { ActionResult } from "@/lib/action-result";
import { requireAction, type GateOptions } from "@/lib/auth/session";
import { ForbiddenError, type Permission } from "@/lib/auth/permissions";
import type { Ctx } from "@/lib/auth/context";
import { BusinessError } from "@/server/services/_base";
import { assertEntry } from "@/server/services/entitlement-guard";
import { logger } from "@/lib/logger";
import { ALREADY_EXISTS, INPUT_INVALID, PERMISSION_DENIED, UNEXPECTED, problemFor } from "@/lib/problem";
import { entryFor } from "@/lib/error-log";
import { recordError } from "@/server/services/error-log";

/** Wraps a server action: authorization, error → friendly message, revalidation. Pass permission
 *  `undefined` for self-service actions that only require being logged in (e.g. account security). */
export async function act(
  permission: Permission | undefined,
  fn: (ctx: Ctx) => Promise<Partial<ActionResult> | void>,
  revalidate: string[] = [],
  gate: GateOptions = {},
  /** The action file this is called from, which says which module it belongs to (src/lib/entitlements/entry-modules.ts). */
  file?: string,
): Promise<ActionResult> {
  let signedIn: Ctx | undefined;
  /** The error log (docs/plans/error-log.md): after the result is decided, one counted row with no free text; it can never change the result. */
  const logged = async (result: ActionResult, error?: unknown): Promise<ActionResult> => {
    if (signedIn && result.ok === false) {
      // an unexpected fault is told apart by its real wording (hashed, never stored); the user is only ever shown the generic text
      const message = error instanceof Error ? error.message : (result.error ?? "");
      await recordError(signedIn, entryFor({ message, problem: result.problem ?? null, source: file ?? null, permission: permission ?? null, error }));
    }
    return result;
  };
  try {
    const ctx = await requireAction(permission, gate);
    signedIn = ctx;
    if (file) assertEntry(ctx, "action", file);
    const r = (await fn(ctx)) ?? {};
    for (const p of revalidate) revalidatePath(p, "layout");
    return { ok: true, message: "Saved.", ...r };
  } catch (e) {
    if (e instanceof ZodError)
      return logged({
        ok: false,
        error: e.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "),
        problem: INPUT_INVALID,
      });
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
      return logged({ ok: false, error: "A record with the same unique value already exists.", problem: ALREADY_EXISTS }, e);
    // Expected, user-facing errors (business rules / permission checks) — safe to show as-is.
    if (e instanceof ForbiddenError) return logged({ ok: false, error: e.message, problem: PERMISSION_DENIED });
    if (e instanceof BusinessError) {
      const problem = problemFor(e.message, e.problem);
      return logged(problem ? { ok: false, error: e.message, problem } : { ok: false, error: e.message });
    }
    // Anything else is unexpected — log/report it in full, but never leak internals to the user.
    logger.error("server_action_failed", { permission, error: e });
    Sentry.captureException(e, { tags: { permission } });
    return logged({ ok: false, error: "Something went wrong. This has been logged for investigation.", problem: UNEXPECTED }, e);
  }
}

/** `const act = actFor("inventory.ts")` at the top of an action file: the same as `act`, held to the module that file belongs to. A test fails if a file does not. */
export const actFor =
  (file: string) =>
  (permission: Permission | undefined, fn: (ctx: Ctx) => Promise<Partial<ActionResult> | void>, revalidate: string[] = [], gate: GateOptions = {}) =>
    act(permission, fn, revalidate, gate, file);

export const s = (v: unknown) => (v === undefined || v === null ? undefined : String(v));
