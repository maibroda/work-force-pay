/**
 * The platform administrator service (docs/plans/threeroots-production-mark.md) is for the command-line tool only. If a page, an action or a route in the web app imported it, a signed-in
 * user could reach a way to create the platform's widest role, so no file under src/app or src/components or src/lib may import it. Only the tool in scripts/ and the tests may.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : []; });

describe("the platform administrator service is not reachable from the web app", () => {
  it("is imported by nothing under src/app, src/components or src/lib, and by no other service", () => {
    const files = [...walk("src/app"), ...walk("src/components"), ...walk("src/lib"), ...walk("src/server")].filter((f) => !f.replace(/\\/g, "/").endsWith("src/server/services/platform-admin.ts"));
    const offenders = files.filter((f) => /services\/platform-admin["']|\.\/platform-admin["']/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("exists, so this guard cannot pass because the file was renamed away", () => {
    expect(statSync("src/server/services/platform-admin.ts").isFile()).toBe(true);
  });
});
