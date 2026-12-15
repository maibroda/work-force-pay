import { describe, expect, it } from "vitest";
import { INDUSTRY_TEMPLATES, planApplication, templateByKey } from "@/lib/industry-templates";

describe("the starter lists are labels only and well formed", () => {
  it("each list has a key, a name and some categories, and keys are unique", () => {
    expect(new Set(INDUSTRY_TEMPLATES.map((t) => t.key)).size).toBe(INDUSTRY_TEMPLATES.length);
    for (const t of INDUSTRY_TEMPLATES) {
      expect(t.name.length).toBeGreaterThan(3);
      expect(t.categories.length).toBeGreaterThanOrEqual(3);
    }
  });
  it("codes are short upper-case words, unique within and across lists, and every name and description is filled in", () => {
    const all = INDUSTRY_TEMPLATES.flatMap((t) => t.categories);
    for (const c of all) {
      expect(c.code).toMatch(/^[A-Z0-9-]{2,14}$/);
      expect(c.name.trim().length).toBeGreaterThan(2);
      expect(c.description.trim().length).toBeGreaterThan(5);
    }
    expect(new Set(all.map((c) => c.code)).size).toBe(all.length);
    expect(new Set(all.map((c) => c.name.toLowerCase())).size).toBe(all.length);
  });
  it("carry nothing but a code, a name and a description: no pay, rate, percentage or term", () => {
    for (const c of INDUSTRY_TEMPLATES.flatMap((t) => t.categories)) expect(Object.keys(c).sort()).toEqual(["code", "description", "name"]);
    expect(JSON.stringify(INDUSTRY_TEMPLATES)).not.toMatch(/\b\d{3,}\b|%|₦|\bnaira\b|\bsalar(y|ies)\b|\brates?\b|\bpay\b/i);
  });
  it("can be looked up by key, and an unknown key is nothing", () => {
    expect(templateByKey("SECURITY")?.name).toBe("Security services");
    expect(templateByKey("NOPE")).toBeUndefined();
  });
});

describe("what adding a list would do", () => {
  const security = templateByKey("SECURITY")!;
  it("adds every category to a company that has none of them", () => {
    const p = planApplication([], security);
    expect(p.toAdd).toHaveLength(security.categories.length);
    expect(p.skipped).toEqual([]);
  });
  it("skips one whose code is already used, whatever it is called there", () => {
    const p = planApplication([{ code: "guard", name: "Door Staff" }], security);
    expect(p.toAdd.map((c) => c.code)).not.toContain("GUARD");
    expect(p.skipped[0]).toMatchObject({ code: "GUARD", because: "the code GUARD is already used" });
  });
  it("skips one whose name is already there under another code, ignoring case and spacing", () => {
    const p = planApplication([{ code: "SEC-G", name: "  security   guard " }], security);
    expect(p.skipped[0]).toMatchObject({ code: "GUARD", because: 'a category named "Security Guard" already exists' });
  });
  it("adding a list twice adds nothing the second time", () => {
    const first = planApplication([], security);
    const second = planApplication(first.toAdd.map((c) => ({ code: c.code, name: c.name })), security);
    expect(second.toAdd).toEqual([]);
    expect(second.skipped).toHaveLength(security.categories.length);
  });
});
