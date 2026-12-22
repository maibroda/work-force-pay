import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NO_BUREAU_APPROVER_HINT, NO_BUREAU_LIBRARY_MESSAGE } from "@/lib/rule-verification";

// docs/plans/minimum-wage-standalone-gaps.md, gap 2 (wording only, founder's choice of 2026-12-19): a company with no bureau has nobody who may name an approver for it.
describe("the wording for a company with no bureau", () => {
  it("tells the company the workaround that already works: a second Company Administrator", () => {
    expect(NO_BUREAU_APPROVER_HINT).toMatch(/no bureau/i);
    expect(NO_BUREAU_APPROVER_HINT).toMatch(/second Company Administrator/);
  });

  it("the payroll stop message names the cause and what to do, and never offers an override", () => {
    expect(NO_BUREAU_LIBRARY_MESSAGE).toMatch(/has no bureau/);
    expect(NO_BUREAU_LIBRARY_MESSAGE).toMatch(/Statutory Rule Library/);
    expect(NO_BUREAU_LIBRARY_MESSAGE).not.toMatch(/override|bypass/i);
  });

  it("the Minimum wage page shows the hint only for a company that is not a bureau's client", () => {
    const page = readFileSync(join(process.cwd(), "src/app/(app)/settings/minimum-wage/page.tsx"), "utf8");
    expect(page).toContain("NO_BUREAU_APPROVER_HINT");
    expect(page).toMatch(/!s\.bureauClient[^\n]*NO_BUREAU_APPROVER_HINT/);
  });
});
