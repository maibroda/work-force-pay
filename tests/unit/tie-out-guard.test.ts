import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

/**
 * Reconciled means one thing: the payslips, the ledger and the bank were compared and agree to the kobo. The only code allowed to put a payroll into that status is
 * the tie-out service. A waiver, an import, an archive step or a clean-up must never set it. This test reads the source and fails if any other file does.
 */
const SRC = join(process.cwd(), "src");
const ALLOWED = ["server", "services", "payroll-tie-out.ts"].join(sep);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

describe("who may set a payroll to Reconciled", () => {
  it("only the tie-out service does", () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      const rel = relative(SRC, file);
      if (rel === ALLOWED) continue;
      readFileSync(file, "utf8")
        .split(/\r?\n/)
        .forEach((line, i) => {
          if (/\b(status|to)\s*:\s*"RECONCILED"/.test(line)) offenders.push(`${rel}:${i + 1}  ${line.trim()}`);
        });
    }
    expect(offenders, `Only src/server/services/payroll-tie-out.ts may set a run to RECONCILED:\n${offenders.join("\n")}`).toEqual([]);
  });

  it("and that file does set it (so this guard is looking at the right thing)", () => {
    const text = readFileSync(join(SRC, ALLOWED), "utf8");
    expect(text).toMatch(/to:\s*"RECONCILED"/);
  });
});
