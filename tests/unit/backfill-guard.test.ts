import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

/** The three things applying the back-fill needs (docs/plans/d8-backfill-script.md). Nothing here touches a database. */
const MODULE = "@/lib/backfill-guard"; // not built yet: a variable, so each test fails on its own instead of the whole file
type Input = { databaseUrl: string | undefined; database: string | undefined; backup: string | undefined; env: Record<string, string | undefined>; now: Date };
const refusals = async (input: Input): Promise<string[]> => (await import(/* @vite-ignore */ MODULE)).applyRefusals(input);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-backfill-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const file = (name: string, bytes: number, ageMinutes: number) => {
  const p = path.join(dir, name);
  fs.writeFileSync(p, Buffer.alloc(bytes));
  const at = new Date(Date.now() - ageMinutes * 60_000);
  fs.utimesSync(p, at, at);
  return p;
};
const ok = (): Input => ({
  databaseUrl: "postgresql://someone:secret-word@localhost:5432/payroll_copy",
  database: "payroll_copy",
  backup: file("fresh.dump", 4096, 5),
  env: { FIELD_MASTER_KEY_V1: Buffer.alloc(32, 7).toString("base64") },
  now: new Date(),
});

describe("applying is refused unless everything is in place", () => {
  it("allows it with the database named, a fresh backup and the key", async () => {
    expect(await refusals(ok())).toEqual([]);
  });

  it("refuses when the database typed is not the one the address points to, or is not typed", async () => {
    expect((await refusals({ ...ok(), database: "payroll" })).join(" ")).toMatch(/database/i);
    expect((await refusals({ ...ok(), database: undefined })).join(" ")).toMatch(/database/i);
    expect((await refusals({ ...ok(), databaseUrl: undefined })).join(" ")).toMatch(/database/i);
  });

  it("on a database that is not on this machine, the name alone is not enough: hosted databases often share one", async () => {
    const hosted = { ...ok(), databaseUrl: "postgresql://postgres.projectref:secret-word@pooler.example.com:5432/postgres" };
    const byName = await refusals({ ...hosted, database: "postgres" });
    expect(byName.join(" ")).toMatch(/postgres\.projectref@pooler\.example\.com\/postgres/);
    expect(byName.join(" ")).not.toMatch(/secret-word/);
    expect(await refusals({ ...hosted, database: "postgres.projectref@pooler.example.com/postgres" })).toEqual([]);
    // a connection redirected elsewhere by a host setting in the address is not "this machine"
    const redirected = { ...ok(), databaseUrl: "postgresql://someone:secret-word@localhost:5432/payroll_copy?host=db.example.com" };
    expect((await refusals(redirected)).join(" ")).toMatch(/database/i);
  });

  it("refuses without a backup, with a missing or tiny file, or with one over an hour old", async () => {
    for (const backup of [undefined, path.join(dir, "nothing.dump"), file("tiny.dump", 10, 5), file("old.dump", 4096, 61)])
      expect((await refusals({ ...ok(), backup })).join(" "), String(backup)).toMatch(/backup/i);
  });

  it("refuses without the master key, and never repeats a secret", async () => {
    const none = await refusals({ ...ok(), env: {} });
    expect(none.join(" ")).toMatch(/key/i);
    const short = await refusals({ ...ok(), env: { FIELD_MASTER_KEY_V1: "c2hvcnQ=" }, database: "wrong" });
    expect(short.join(" ")).toMatch(/key/i);
    expect(short.join(" ")).not.toMatch(/secret-word|c2hvcnQ/);
  });
});
