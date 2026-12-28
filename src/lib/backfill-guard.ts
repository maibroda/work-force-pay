/**
 * What applying the sealing back-fill needs (docs/plans/d8-backfill-script.md): the target confirmed by typing it, a backup made within the last hour, and the master key.
 * It reads a file's size and time and nothing else. No refusal repeats a password or a key.
 *
 * On this machine the database's name is enough to type. Anywhere else it is not: hosted databases are often all called "postgres", so the user, host and database are asked for.
 */
import fs from "node:fs";

export type ApplyInput = {
  databaseUrl: string | undefined;
  /** What the person typed with --database. */
  database: string | undefined;
  /** The file given with --backup. */
  backup: string | undefined;
  env: Record<string, string | undefined>;
  now: Date;
};

const MAX_BACKUP_AGE_MS = 60 * 60_000;
const MIN_BACKUP_BYTES = 1024; // the size below which db-backup itself throws a backup away
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const bare = (host: string) => host.replace(/^\[|\]$/g, "").toLowerCase();

/** What has to be typed to confirm the target, and where it is, without the password. Nothing if the address cannot be read. */
export function targetOf(databaseUrl: string | undefined): { confirm: string; where: string } | null {
  let url: URL;
  try {
    url = new URL((databaseUrl ?? "").trim());
  } catch {
    return null;
  }
  const name = decodeURIComponent(url.pathname.replace(/^\//, ""));
  const host = bare(url.searchParams.get("host") || url.hostname); // a host setting redirects the connection
  if (!name || !host) return null;
  const where = `${decodeURIComponent(url.username)}@${host}/${name}`;
  return { confirm: LOCAL_HOSTS.has(host) && LOCAL_HOSTS.has(bare(url.hostname)) ? name : where, where };
}

/** Why applying is refused; empty when it may go ahead. */
export function applyRefusals({ databaseUrl, database, backup, env, now }: ApplyInput): string[] {
  const reasons: string[] = [];

  const target = targetOf(databaseUrl);
  if (!target) reasons.push("DATABASE_URL could not be read, so the database is unknown.");
  else if (database !== target.confirm) reasons.push(`Confirm the database by typing it: --database ${target.confirm}`);

  const stat = backup && fs.existsSync(backup) ? fs.statSync(backup) : null;
  if (!stat?.isFile() || stat.size < MIN_BACKUP_BYTES) reasons.push("Give a backup file made just now: --backup <file>. None was found, or it is too small to be one.");
  else if (now.getTime() - stat.mtimeMs > MAX_BACKUP_AGE_MS) reasons.push("The backup is more than an hour old. Make a new one and check that it restores.");

  const version = Number(env.FIELD_MASTER_KEY_CURRENT ?? "1");
  if (Buffer.from(env[`FIELD_MASTER_KEY_V${version}`] ?? "", "base64").length !== 32)
    reasons.push(`The master key is not set, or is not a base64 32-byte secret (FIELD_MASTER_KEY_V${Number.isInteger(version) ? version : 1}).`);

  return reasons;
}
