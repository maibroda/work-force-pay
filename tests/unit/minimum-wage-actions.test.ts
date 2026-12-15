import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Bulk onboarding 3b, slice 1b-D2: a hidden button is not a control. Each server action behind the minimum wage screens must ask for the right permission BEFORE it does anything, and each page must ask
 * for its own. This reads the source (as the two-factor coverage test does) so a later edit that drops or loosens a permission fails here. The services check the same rights again and are tested
 * separately (minimum-wage-setting.test.ts, minimum-wage-library.test.ts).
 */
const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
/** The text of one exported async function, up to the next export. */
function body(src: string, name: string): string {
  const start = src.indexOf(`export async function ${name}(`);
  if (start < 0) throw new Error(`${name} is not exported`);
  const next = src.indexOf("\nexport ", start + 10);
  return src.slice(start, next < 0 ? undefined : next);
}
const firstPermission = (fn: string) => /act\(\s*"([a-z.]+)"/.exec(fn)?.[1];

describe("the minimum wage server actions", () => {
  const src = read("src/app/actions/minimum-wage.ts");
  it("is a server-action file held to the payroll module", () => {
    expect(src.startsWith('"use server"')).toBe(true);
    expect(src).toContain('actFor("minimum-wage.ts")');
  });
  it("asking to switch the requirement off asks for the settings right", () => {
    expect(firstPermission(body(src, "requestMinimumWageOffAction"))).toBe("settings.manage");
  });
  it("deciding asks for the approve right, never the settings right", () => {
    const fn = body(src, "decideMinimumWageChangeAction");
    expect(firstPermission(fn)).toBe("minimumwage.setting.approve");
    expect(fn).toContain("decideMinimumWageChange(");
  });
  it("switching back on asks for the settings right", () => {
    expect(firstPermission(body(src, "switchMinimumWageOnAction"))).toBe("settings.manage");
  });
  it("every exported action in the file passes a permission (none is open to anyone signed in)", () => {
    const names = [...src.matchAll(/export async function (\w+)\(/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThanOrEqual(3);
    for (const n of names) expect(firstPermission(body(src, n)), n).toBeTruthy();
  });
});

describe("entering a minimum wage version", () => {
  it("the bureau's entry action asks for the right to manage the rule library", () => {
    const src = read("src/app/actions/rule-library.ts");
    const fn = body(src, "createMinimumWageRuleAction");
    expect(firstPermission(fn)).toBe("rules.manage");
    expect(fn).toContain("createMinimumWageRule(");
    expect(fn).toContain("minimumWageFormToInput(");
  });
});

describe("the pages", () => {
  it("the company page asks for the right to see payroll", () => {
    expect(read("src/app/(app)/settings/minimum-wage/page.tsx")).toMatch(/requirePage\("payroll\.view"\)/);
  });
  it("the bureau pages still ask for the bureau right, and the entry form is shown only to people who may manage rules", () => {
    const list = read("src/app/(app)/bureau/rules/page.tsx");
    expect(list).toMatch(/requirePage\("bureau\.view"\)/);
    expect(list).toMatch(/can\(ctx\.role, "rules\.manage"\)/);
    expect(read("src/app/(app)/bureau/rules/[id]/page.tsx")).toMatch(/requirePage\("bureau\.view"\)/);
  });
  it("the company page offers the decide buttons only on the strength of the approve right the service reports, and never to the person who asked", () => {
    const page = read("src/app/(app)/settings/minimum-wage/page.tsx");
    expect(page).toContain("canApprove");
    expect(page).toMatch(/requestedByUserId\s*!==\s*ctx\.userId|requestedByUserId\s*===\s*ctx\.userId/);
  });
});
