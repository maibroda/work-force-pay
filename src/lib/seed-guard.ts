/**
 * The seed guard. `prisma/seed.ts` TRUNCATES every table before loading the demo data, so run against a real database it would erase it. This decides, before anything is
 * touched, whether the seed may run against the database named by DATABASE_URL.
 *
 * Which password the seeded logins get is decided by `seedPassword`, at the foot of this file.
 *
 * Allowed as before: a database on this machine (localhost, 127.0.0.1, ::1) when NODE_ENV is not "production". Anything else is refused, unless the person has typed a
 * confirmation in SEED_CONFIRM_RESET: the database's name where it is on this machine, and user@host/database anywhere else, because hosted databases often share a name
 * (src/lib/db-target.ts). A yes, a true or another database's details do not count, so a command copied from one place cannot reset another.
 *
 * It never returns or prints the password, the user or the full address: only the database name and the host.
 */
import { isLocalHost, readDbAddress, targetOf } from "./db-target";

export type SeedGuard = { ok: true; target: string; confirmed: boolean } | { ok: false; reason: string };

export function checkSeedTarget(env: Record<string, string | undefined>): SeedGuard {
  const raw = (env.DATABASE_URL ?? "").trim();
  if (!raw) return { ok: false, reason: "Refusing to reset: DATABASE_URL is not set, so the target database is unknown." };
  const address = readDbAddress(raw);
  if (!address) return { ok: false, reason: "Refusing to reset: DATABASE_URL could not be read, so the target database is unknown." };
  const { name, user, urlHost: host, redirect } = address;

  const reasons: string[] = [];
  if (env.NODE_ENV === "production") reasons.push("NODE_ENV is production");
  if (!isLocalHost(host)) reasons.push(`the database host is ${host || "unknown"}, not this machine`);
  if (redirect && !isLocalHost(redirect)) reasons.push(`the connection is redirected to ${redirect}, not this machine`);

  const where = `${name || "(no name)"} on ${host || "unknown host"}`;
  if (reasons.length === 0) return { ok: true, target: where, confirmed: false };
  const target = targetOf(raw);
  if (target && env.SEED_CONFIRM_RESET === target.confirm) return { ok: true, target: where, confirmed: true };
  // the user name is never printed: the person fills it in from their own settings
  const toType = !target || target.confirm === name ? name : user ? `USER${target.where.slice(user.length)}, with USER replaced by the user name in DATABASE_URL` : target.where;
  return {
    ok: false,
    reason:
      `Refusing to reset database "${name || "(no name)"}" on ${host || "unknown host"}: ${reasons.join("; ")}. The seed erases EVERY table. ` +
      (target ? `If you are certain this is the database to erase, run again with SEED_CONFIRM_RESET=${toType}.` : `DATABASE_URL names no database or no host, so it cannot be confirmed.`),
  };
}

/** Returns what to print ("name on host") or throws the refusal. */
export function assertSeedTarget(env: Record<string, string | undefined>): string {
  const r = checkSeedTarget(env);
  if (!r.ok) throw new Error(r.reason);
  return r.target;
}

/** The demo password printed in the public repository. */
export const PUBLISHED_DEMO_PASSWORD = "Password123!";

/** The shortest password of your own the seed accepts. */
export const SEED_PASSWORD_MIN = 12;

/**
 * The password every seeded login gets, decided before anything is deleted. The published demo password is in the public repository, so it goes only into a database on this machine
 * when nothing else is asked for. A database that had to be confirmed (elsewhere, or in production) needs SEED_DEMO_PASSWORD. A chosen password is used wherever it is set,
 * never silently ignored. It throws the refusal, which never contains a password.
 */
export function seedPassword(env: Record<string, string | undefined>, published: string): string {
  const r = checkSeedTarget(env);
  if (!r.ok) throw new Error(r.reason);
  const chosen = env.SEED_DEMO_PASSWORD ?? "";
  if (!chosen) {
    if (!r.confirmed) return published;
    throw new Error(
      `Refusing to reset ${r.target}: this is not an ordinary local database, so the published demo password may not be used. Set SEED_DEMO_PASSWORD to a password of your own, ` +
        `${SEED_PASSWORD_MIN} characters or more.`,
    );
  }
  if (chosen.length < SEED_PASSWORD_MIN || chosen.toLowerCase() === published.toLowerCase()) {
    throw new Error(`Refusing to reset ${r.target}: SEED_DEMO_PASSWORD must be ${SEED_PASSWORD_MIN} characters or more and must not be the published demo password.`);
  }
  return chosen;
}
