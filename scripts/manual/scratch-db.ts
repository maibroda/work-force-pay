/**
 * The one safety rule of the screenshot script: it may only ever touch a scratch database of its own.
 *
 * Why this exists: the demo seed EMPTIES every table before it fills them, so pointing the script at the wrong
 * database would erase it. The rule is deliberately narrow and has no override:
 *   - the host must be this machine (localhost, 127.0.0.1 or ::1), so the hosted database can never be reached;
 *   - the database name must be lowercase letters, digits and underscores AND end in `_manual`, so the
 *     development database (`workforcepay`) and every test database (`workforcepay_test…`) are refused;
 *   - the connection string may not swap the host through a query option (`?host=…`);
 *   - the script reads its target from MANUAL_DATABASE_URL only, never from DATABASE_URL or TEST_DATABASE_URL.
 *
 * Refusals never print the connection string (it carries a password).
 */

export class ScratchDatabaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScratchDatabaseError";
  }
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const NAME_RULE = /^[a-z][a-z0-9_]*_manual$/;
const HOST_OVERRIDES = ["host", "hostaddr", "service"];

export interface ScratchDatabase {
  host: string;
  port: string;
  database: string;
}

/** Throws ScratchDatabaseError unless `raw` is a connection string for a local database named *_manual. */
export function assertScratchDatabase(raw: string | undefined): ScratchDatabase {
  const refuse = (why: string): never => {
    throw new ScratchDatabaseError(`Refusing to run: ${why} The screenshot script only uses a local scratch database whose name ends in _manual.`);
  };
  if (!raw || !raw.trim()) return refuse("no database was given.");
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return refuse("the database address could not be read.");
  }
  if (u.protocol !== "postgresql:" && u.protocol !== "postgres:") return refuse("the address is not a Postgres address.");
  if (!LOCAL_HOSTS.has(u.hostname.toLowerCase())) return refuse(`the database is not on this machine (host "${u.hostname}").`);
  for (const k of HOST_OVERRIDES) {
    if (u.searchParams.has(k)) return refuse(`the address tries to change the host with "${k}".`);
  }
  let database: string;
  try {
    database = decodeURIComponent(u.pathname.replace(/^\//, ""));
  } catch {
    return refuse("the database name could not be read.");
  }
  if (!NAME_RULE.test(database)) return refuse(`the database "${database}" is not a scratch database.`);
  return { host: u.hostname, port: u.port || "5432", database };
}

/** The scratch database address from MANUAL_DATABASE_URL, or a refusal. DATABASE_URL is never consulted. */
export function scratchDatabaseUrl(env: Record<string, string | undefined>): string {
  const raw = env.MANUAL_DATABASE_URL;
  if (!raw || !raw.trim()) {
    throw new ScratchDatabaseError(
      "Refusing to run: MANUAL_DATABASE_URL is not set. The screenshot script never uses DATABASE_URL or TEST_DATABASE_URL; give it the address of a local scratch database whose name ends in _manual.",
    );
  }
  assertScratchDatabase(raw);
  return raw.trim();
}
