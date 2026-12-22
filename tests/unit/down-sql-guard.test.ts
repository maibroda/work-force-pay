import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A rollback script (down.sql) with a SAFETY STOP, a `DO` block that raises to refuse, must run as ONE transaction. Run with plain `psql -f`, which carries on
 * after an error, an unwrapped script prints its refusal and then drops the tables and columns anyway. Inside BEGIN and COMMIT, the refusal undoes everything.
 */
const ROOT = join(__dirname, "../../prisma/migrations");

/** The script without comment lines and blank lines. */
const codeLines = (sql: string) =>
  sql
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("--"));

/** A `DO` block that raises an error. A RAISE inside a trigger function the script restores is not a safety stop. */
export function hasSafetyStop(sql: string): boolean {
  const blocks = codeLines(sql).join("\n").matchAll(/\bDO\s+(\$\w*\$)([\s\S]*?)\1/g);
  return [...blocks].some(([, , body]) => /\bRAISE\b(?!\s+(NOTICE|WARNING|INFO|LOG|DEBUG)\b)/i.test(body));
}

/** Opens with BEGIN, closes with COMMIT, and ends no transaction in between. */
export function isOneTransaction(sql: string): boolean {
  const lines = codeLines(sql);
  const control = lines.filter((l) => /^(BEGIN|START TRANSACTION|COMMIT|ROLLBACK|END|ABORT)( TRANSACTION| WORK)?;$/i.test(l) && l !== "END;");
  return lines[0] === "BEGIN;" && lines[lines.length - 1] === "COMMIT;" && control.length === 2;
}

const downScripts = readdirSync(ROOT)
  .filter((m) => existsSync(join(ROOT, m, "down.sql")))
  .map((m) => ({ migration: m, sql: readFileSync(join(ROOT, m, "down.sql"), "utf8") }));

describe("rollback scripts with a safety stop", () => {
  it("run as one transaction, so a refusal undoes the whole script", () => {
    const guarded = downScripts.filter((s) => hasSafetyStop(s.sql));
    expect(guarded.length).toBeGreaterThanOrEqual(14); // the check itself must keep finding them
    expect(guarded.filter((s) => !isOneTransaction(s.sql)).map((s) => s.migration)).toEqual([]);
  });

  it("tells a safety stop from a trigger that only restores a refusal", () => {
    expect(hasSafetyStop("DO $$\nBEGIN\n  RAISE EXCEPTION 'in use';\nEND $$;\nDROP TABLE x;")).toBe(true);
    expect(hasSafetyStop("CREATE FUNCTION f() RETURNS trigger AS $$\nBEGIN\n  RAISE EXCEPTION 'no';\nEND;\n$$ LANGUAGE plpgsql;")).toBe(false);
    expect(hasSafetyStop("DO $$ BEGIN RAISE NOTICE 'nothing to do'; END $$;")).toBe(false);
  });

  it("is not satisfied by a script that commits part way", () => {
    expect(isOneTransaction("-- note\nBEGIN;\nDROP TABLE x;\nCOMMIT;")).toBe(true);
    expect(isOneTransaction("DROP TABLE x;")).toBe(false);
    expect(isOneTransaction("BEGIN;\nDROP TABLE x;\nCOMMIT;\nBEGIN;\nDROP TABLE y;\nCOMMIT;")).toBe(false);
  });
});
