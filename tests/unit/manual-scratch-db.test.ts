/**
 * The screenshot script ("manual:shots") seeds a database, and the seed empties every table first. So the one
 * thing that must never happen is the script touching a database that holds anything real or anything that is
 * not its own. These tests pin the refusal: only a LOCAL database whose name ends in `_manual` is accepted, and
 * the script reads its target from MANUAL_DATABASE_URL only, never from DATABASE_URL or TEST_DATABASE_URL.
 *
 * Every URL below is invented; the password in them is a made-up word used to prove it is never printed.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { assertScratchDatabase, scratchDatabaseUrl, ScratchDatabaseError } from "../../scripts/manual/scratch-db";

const PW = "hunter2-made-up";
const url = (host: string, db: string, extra = "") => `postgresql://postgres:${PW}@${host}/${db}${extra}`;

describe("the scratch database guard accepts only a local database named *_manual", () => {
  it("accepts the standard scratch database on every spelling of 'this machine'", () => {
    expect(assertScratchDatabase(url("localhost:5432", "workforcepay_manual")).database).toBe("workforcepay_manual");
    expect(assertScratchDatabase(url("127.0.0.1:5432", "workforcepay_manual")).database).toBe("workforcepay_manual");
    expect(assertScratchDatabase(url("[::1]:5432", "workforcepay_manual")).database).toBe("workforcepay_manual");
    expect(assertScratchDatabase(`postgres://u:${PW}@localhost/other_manual`).database).toBe("other_manual");
  });

  it("refuses the development database, the test databases and any database not named *_manual", () => {
    for (const db of [
      "workforcepay", // the development database
      "workforcepay_test",
      "workforcepay_test_hc", // a worktree's own test database
      "postgres",
      "manual", // no prefix
      "_manual", // nothing before the suffix
      "workforcepay_manual_old", // does not END in _manual
      "workforcepay_manual2",
      "WorkforcePay_MANUAL", // case: not the exact lowercase name
      "workforcepay-manual", // hyphen, not underscore
    ]) {
      expect(() => assertScratchDatabase(url("localhost:5432", db)), db).toThrow(ScratchDatabaseError);
    }
  });

  it("refuses any host that is not this machine, even when the name ends in _manual (the hosted Supabase database included)", () => {
    for (const host of [
      "db.abcdefghijklmnop.supabase.co:5432",
      "aws-0-eu-west-1.pooler.supabase.com:6543",
      "example.com:5432",
      "10.0.0.5:5432",
      "localhost.example.com:5432", // looks local, is not
      "0.0.0.0:5432",
    ]) {
      expect(() => assertScratchDatabase(url(host, "workforcepay_manual")), host).toThrow(ScratchDatabaseError);
    }
  });

  it("refuses a connection string that tries to swap the host through a query option", () => {
    for (const extra of ["?host=db.abcdefghijklmnop.supabase.co", "?hostaddr=203.0.113.9", "?service=prod", "?sslmode=require&host=example.com"]) {
      expect(() => assertScratchDatabase(url("localhost:5432", "workforcepay_manual", extra)), extra).toThrow(ScratchDatabaseError);
    }
  });

  it("refuses a missing, empty, malformed or non-postgres value", () => {
    for (const bad of [undefined, "", "   ", "not a url", "localhost/workforcepay_manual", "mysql://u:p@localhost/workforcepay_manual", "file:./workforcepay_manual"]) {
      expect(() => assertScratchDatabase(bad as string | undefined), String(bad)).toThrow(ScratchDatabaseError);
    }
  });

  it("never prints the password in its refusal", () => {
    for (const bad of [url("example.com:5432", "workforcepay_manual"), url("localhost:5432", "workforcepay")]) {
      try {
        assertScratchDatabase(bad);
        throw new Error("should have refused");
      } catch (e) {
        expect(e).toBeInstanceOf(ScratchDatabaseError);
        expect((e as Error).message).not.toContain(PW);
      }
    }
  });
});

describe("the script's target comes from MANUAL_DATABASE_URL only", () => {
  const dev = url("localhost:5432", "workforcepay");
  const scratch = url("localhost:5432", "workforcepay_manual");

  it("ignores DATABASE_URL and TEST_DATABASE_URL: with MANUAL_DATABASE_URL unset it refuses even though they exist", () => {
    expect(() => scratchDatabaseUrl({ DATABASE_URL: dev, TEST_DATABASE_URL: url("localhost:5432", "workforcepay_test_hc") })).toThrow(ScratchDatabaseError);
    // and a scratch-looking DATABASE_URL is still not accepted as the target
    expect(() => scratchDatabaseUrl({ DATABASE_URL: scratch })).toThrow(ScratchDatabaseError);
  });

  it("returns MANUAL_DATABASE_URL when it is a scratch database, whatever DATABASE_URL says", () => {
    expect(scratchDatabaseUrl({ DATABASE_URL: dev, MANUAL_DATABASE_URL: scratch })).toBe(scratch);
  });

  it("refuses when MANUAL_DATABASE_URL points at the development database", () => {
    expect(() => scratchDatabaseUrl({ DATABASE_URL: dev, MANUAL_DATABASE_URL: dev })).toThrow(ScratchDatabaseError);
  });
});

describe("the real script refuses before it does anything", () => {
  const script = path.resolve(__dirname, "..", "..", "scripts", "manual", "shots.ts");
  const tsx = path.resolve(__dirname, "..", "..", "node_modules", "tsx", "dist", "cli.mjs");
  const run = (env: Record<string, string>) =>
    spawnSync(process.execPath, [tsx, script], {
      // a clean environment on purpose: nothing from the developer's .env reaches it
      env: { NODE_ENV: "test", PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", ...env },
      encoding: "utf8",
      timeout: 170_000,
    });

  it("exits with an error and says why when the target is the development database", () => {
    const r = run({ MANUAL_DATABASE_URL: url("localhost:5432", "workforcepay"), DATABASE_URL: url("localhost:5432", "workforcepay") });
    expect(r.status).not.toBe(0);
    expect(`${r.stdout}${r.stderr}`).toMatch(/refus/i);
    expect(`${r.stdout}${r.stderr}`).not.toContain(PW);
  }, 180_000);

  it("exits with an error when only DATABASE_URL is set (it is never used as the target)", () => {
    const r = run({ DATABASE_URL: url("localhost:5432", "workforcepay_manual") });
    expect(r.status).not.toBe(0);
    expect(`${r.stdout}${r.stderr}`).toMatch(/MANUAL_DATABASE_URL/);
  }, 180_000);
});
