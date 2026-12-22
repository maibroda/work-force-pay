import { describe, expect, it } from "vitest";
import { parseChapter, isReviewed, ChapterError } from "@/lib/help/chapter";

const good = `---
title: Getting started
summary: Signing in and finding your way.
audiences: [all]
order: 10
status: draft
---
# Getting started

Body.`;

describe("a chapter's header", () => {
  it("reads title, summary, audiences, order and status; the slug comes from the file name", () => {
    const c = parseChapter(good, "10-getting-started.md");
    expect(c).toMatchObject({ slug: "getting-started", title: "Getting started", summary: "Signing in and finding your way.", audiences: ["all"], order: 10, status: "draft" });
    expect(c.body.startsWith("# Getting started")).toBe(true);
  });
  it("reads several audiences and a journey", () => {
    const c = parseChapter(good.replace("[all]", "[payroll_officer, payroll_checker]").replace("order: 10", "order: 20\njourney: payroll"), "20-run.md");
    expect(c.audiences).toEqual(["payroll_officer", "payroll_checker"]);
    expect(c.journey).toBe("payroll");
  });
  it("refuses a chapter with no header", () => {
    expect(() => parseChapter("# Just text", "a.md")).toThrow(ChapterError);
  });
  it("refuses a missing title, summary, audiences or order", () => {
    for (const k of ["title", "summary", "audiences", "order"]) {
      const broken = good.split("\n").filter((l) => !l.startsWith(k + ":")).join("\n");
      expect(() => parseChapter(broken, "a.md"), k).toThrow(ChapterError);
    }
  });
  it("refuses an audience that does not exist", () => {
    expect(() => parseChapter(good.replace("[all]", "[payroll_officer, wizard]"), "a.md")).toThrow(/wizard/);
  });
  it("refuses a status other than draft or reviewed, and a file name that makes no slug", () => {
    expect(() => parseChapter(good.replace("status: draft", "status: final"), "a.md")).toThrow(ChapterError);
    expect(() => parseChapter(good, "Bad Name.md")).toThrow(ChapterError);
  });
});

describe("the Draft band", () => {
  it("a chapter is reviewed only when it says reviewed AND names who and when", () => {
    const rev = good.replace("status: draft", "status: reviewed\nreviewedBy: The founder\nreviewedOn: 2026-12-20");
    expect(isReviewed(parseChapter(rev, "a.md"))).toBe(true);
    expect(isReviewed(parseChapter(good, "a.md"))).toBe(false);
  });
  it("even a chapter object that says reviewed is not shown as reviewed unless it names who and when (a second line of defence behind the parser)", () => {
    expect(isReviewed({ status: "reviewed" })).toBe(false);
    expect(isReviewed({ status: "reviewed", reviewedBy: "X" })).toBe(false);
    expect(isReviewed({ status: "reviewed", reviewedOn: "2026-12-20" })).toBe(false);
    expect(isReviewed({ status: "draft", reviewedBy: "X", reviewedOn: "2026-12-20" })).toBe(false);
    expect(isReviewed({ status: "reviewed", reviewedBy: "X", reviewedOn: "2026-12-20" })).toBe(true);
  });
  it("a chapter that says reviewed with no reviewer or date is refused, never silently shown as reviewed", () => {
    expect(() => parseChapter(good.replace("status: draft", "status: reviewed"), "a.md")).toThrow(/reviewedBy|reviewedOn/);
    expect(() => parseChapter(good.replace("status: draft", "status: reviewed\nreviewedBy: X"), "a.md")).toThrow(/reviewedOn/);
    expect(() => parseChapter(good.replace("status: draft", "status: reviewed\nreviewedBy: X\nreviewedOn: 20 Dec"), "a.md")).toThrow(/reviewedOn/);
  });
});
