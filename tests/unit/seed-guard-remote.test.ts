import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkSeedTarget } from "@/lib/seed-guard";

// Plan: docs/plans/reset-safety-check.md. Two gaps in what stops a database being erased by mistake. Every address here is invented, and nothing listens at any of them.

/** Two hosted projects that share a host and a database name, as hosted ones often do. Only the user tells them apart. */
const pooled = (ref: string) => `postgresql://postgres.${ref}:never-print-me@pooler.example.invalid:5432/postgres`;
const run = (env: Record<string, string | undefined>) => checkSeedTarget(env);
const reasonOf = (r: ReturnType<typeof checkSeedTarget>) => (r.ok ? "" : r.reason);

describe("confirming a database that is not on this machine", () => {
  it("is not satisfied by the database's name alone", () => {
    expect(run({ DATABASE_URL: pooled("alpha"), SEED_CONFIRM_RESET: "postgres" }).ok).toBe(false);
  });
  it("is satisfied by user@host/database", () => {
    expect(run({ DATABASE_URL: pooled("alpha"), SEED_CONFIRM_RESET: "postgres.alpha@pooler.example.invalid/postgres" })).toMatchObject({ ok: true, confirmed: true });
  });
  it("does not carry from one project to another with the same host and name", () => {
    const forAlpha = "postgres.alpha@pooler.example.invalid/postgres";
    expect(run({ DATABASE_URL: pooled("alpha"), SEED_CONFIRM_RESET: forAlpha }).ok).toBe(true);
    expect(run({ DATABASE_URL: pooled("beta"), SEED_CONFIRM_RESET: forAlpha }).ok).toBe(false);
  });
  it("says what to type, without printing the user or the password", () => {
    const text = reasonOf(run({ DATABASE_URL: pooled("alpha") }));
    expect(text).toContain("SEED_CONFIRM_RESET=USER@pooler.example.invalid/postgres");
    expect(text).not.toMatch(/never-print-me|postgres\.alpha/);
  });
  it("asks for the user the connection really uses when the address overrides it", () => {
    const url = "postgresql://shown:pw@db.example.invalid:5432/postgres?user=real";
    expect(run({ DATABASE_URL: url, SEED_CONFIRM_RESET: "shown@db.example.invalid/postgres" }).ok).toBe(false);
    expect(run({ DATABASE_URL: url, SEED_CONFIRM_RESET: "real@db.example.invalid/postgres" }).ok).toBe(true);
  });
  it("reads a repeated host setting as the connection does: the last one wins", () => {
    expect(run({ DATABASE_URL: "postgresql://u:p@localhost/payroll?host=localhost&host=db.example.invalid" }).ok).toBe(false);
  });
});

// `npm run db:reset` must be refused before Prisma is started. No test here can reset a database: where Prisma is reached at all, nothing listens at the address.
describe("npm run db:reset", () => {
  it("does not go straight to Prisma's reset", () => {
    const scripts = (JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts;
    expect(scripts["db:reset"]).toContain("scripts/db-reset.ts");
  });

  const reset = (env: Record<string, string>, args: string[] = []) => {
    try {
      const out = execFileSync("npx", ["tsx", "scripts/db-reset.ts", ...args], {
        env: { ...process.env, NODE_ENV: "test", SEED_CONFIRM_RESET: "", SEED_DEMO_PASSWORD: "", DOTENV_CONFIG_QUIET: "true", ...env },
        encoding: "utf8",
        stdio: "pipe",
        shell: process.platform === "win32",
        timeout: 120_000,
      });
      return { code: 0, text: out };
    } catch (e) {
      const err = e as { status?: number; stderr?: string; stdout?: string };
      return { code: err.status ?? 1, text: `${err.stdout ?? ""}${err.stderr ?? ""}` };
    }
  };

  it("refuses a database that is not on this machine, and does not print the password", () => {
    const r = reset({ DATABASE_URL: pooled("alpha") });
    expect(r.code).not.toBe(0);
    expect(r.text).toMatch(/Refusing to reset database "postgres" on pooler\.example\.invalid/);
    expect(r.text).not.toContain("never-print-me");
  });
  // Port 1 of this machine: nothing listens there, so Prisma is reached and can change nothing.
  const nowhereLocal = "postgresql://u:never-print-me@localhost:1/reset_check";
  it("on this machine, checks and then goes on to Prisma", () => {
    const r = reset({ DATABASE_URL: nowhereLocal });
    expect(r.text).toMatch(/Resetting database reset_check on localhost/);
    expect(r.code).not.toBe(0); // there is no database there to reset
    expect(r.text).not.toContain("never-print-me");
  });
  it("takes no options, so nothing can point Prisma somewhere the check did not look", () => {
    const r = reset({ DATABASE_URL: nowhereLocal }, ["--schema=elsewhere.prisma"]);
    expect(r.code).not.toBe(0);
    expect(r.text).toMatch(/takes no options/);
    expect(r.text).not.toMatch(/Resetting database/);
  });
  it("refuses before erasing when the demo data could not be loaded afterwards", () => {
    const r = reset({ DATABASE_URL: pooled("alpha"), SEED_CONFIRM_RESET: "postgres.alpha@pooler.example.invalid/postgres" });
    expect(r.code).not.toBe(0);
    expect(r.text).toMatch(/SEED_DEMO_PASSWORD/);
    expect(r.text).not.toContain("never-print-me");
  });
}, 300_000);
