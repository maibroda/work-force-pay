/**
 * A structural guard (docs/plans/minimum-wage-standalone-gaps.md, gap 1, option C, chosen by the founder on 2026-12-19).
 * The payroll gate verifies a company's statutory rules against its BUREAU's library. That is safe only while every company the application makes belongs to a bureau, because
 * a company with no bureau has nothing to be verified against. Today the single place that makes a company is a bureau adding a client (src/server/services/bureau.ts, which always
 * sets bureauOrganizationId). This test fails the day a second way to make a company is added, so that is a conscious decision with the plan in front of the person making it.
 * It reads source text only. The seed and the tests make companies for demonstration and are not application code.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(process.cwd(), "src");
const ALLOWED = ["src/server/services/bureau.ts"];
const CREATES = /\.organization\.(create|createMany|createManyAndReturn|upsert)\s*\(|INSERT\s+INTO\s+"?Organization"?\s*[("]/i;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}
const rel = (p: string) => relative(process.cwd(), p).replace(/\\/g, "/");

describe("only a bureau adding a client makes a company", () => {
  const hits = files(SRC).filter((f) => CREATES.test(readFileSync(f, "utf8"))).map(rel).sort();

  it("the only application code that creates an organization is the bureau's onboarding of a client", () => {
    expect(
      hits,
      "A new way to create a company was added. A company with no bureau has no Statutory Rule Library, so the payroll gate cannot verify its rules. Read docs/plans/minimum-wage-standalone-gaps.md before allowing it, and add the file to ALLOWED only on the founder's decision.",
    ).toEqual(ALLOWED);
  });

  it("that code always sets the bureau on the company it makes", () => {
    const text = readFileSync(join(process.cwd(), ALLOWED[0]), "utf8");
    const call = text.slice(text.search(/\.organization\.create\s*\(/));
    expect(call.slice(0, 400)).toContain("bureauOrganizationId");
  });

  it("the pattern really finds a creation (so an empty result can never pass by accident)", () => {
    expect(CREATES.test("await tx.organization.create({ data: {} })")).toBe(true);
    expect(CREATES.test("await db.organization.upsert({ where: {} })")).toBe(true);
    expect(CREATES.test('INSERT INTO "Organization" (id) VALUES (1)')).toBe(true);
    expect(CREATES.test("await db.organization.update({ where: {} })")).toBe(false);
  });
});
