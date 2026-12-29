/**
 * What applying the sealing back-fill needs (docs/plans/d8-backfill-script.md): the target confirmed by typing it, a backup made within the last hour, and the master key.
 * It reads a file's size and time and nothing else. No refusal repeats a password or a key. What has to be typed is decided in src/lib/db-target.ts.
 */
import fs from "node:fs";
import { targetOf } from "./db-target";

export { targetOf };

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
