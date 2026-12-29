import { describe, expect, it } from "vitest";
import { ChapterError, isReviewed, parseChapter } from "@/lib/help/chapter";
import { bandWords, listLabel } from "@/lib/help/draft-words";

/** The founder's brief (29 December 2026): a manual chapter is Draft, Under Review, Approved or Published, with a version, a reviewer, a date and a history. */
const chapter = (...header: string[]) => parseChapter(["---", "title: After approval", "summary: One sentence.", "audiences: [all]", "order: 10", ...header, "---", "Body."].join("\n"), "10-after.md");

const APPROVAL = "history: 2026-12-29 | 1.0 | approved | The founder";
const approved = ["status: approved", "version: 1.0", "reviewedBy: The founder", "reviewedOn: 2026-12-29", APPROVAL];
const published = ["status: published", "version: 1.0", "reviewedBy: The founder", "reviewedOn: 2026-12-29", "history: 2026-12-28 | 1.0 | under_review | The founder", APPROVAL, "history: 2026-12-30 | 1.0 | published | The founder"];

describe("the four approval statuses", () => {
  it("accepts draft and under review without a reviewer, and neither counts as approved", () => {
    for (const status of ["draft", "under_review"]) expect(isReviewed(chapter(`status: ${status}`))).toBe(false);
  });

  it("accepts approved and published with a version, a reviewer, a date and a history, and keeps the history in order", () => {
    expect(isReviewed(chapter(...approved))).toBe(true);
    const c = chapter(...published);
    expect(isReviewed(c)).toBe(true);
    expect(c.version).toBe("1.0");
    expect(c.history?.map((h) => [h.on, h.version, h.status, h.by])).toEqual([
      ["2026-12-28", "1.0", "under_review", "The founder"],
      ["2026-12-29", "1.0", "approved", "The founder"],
      ["2026-12-30", "1.0", "published", "The founder"],
    ]);
  });

  it.each(["version", "reviewedBy", "reviewedOn"])("refuses an approved chapter with no %s", (field) => {
    expect(() => chapter(...approved.filter((l) => !l.startsWith(`${field}:`)))).toThrow(new RegExp(field));
  });

  it("refuses an approved or published chapter with no approval of this version in its history", () => {
    expect(() => chapter(...approved.filter((l) => l !== APPROVAL))).toThrow(/history/);
    expect(() => chapter(...published.filter((l) => l !== APPROVAL))).toThrow(/history/);
    expect(() => chapter(...approved.map((l) => (l === "version: 1.0" ? "version: 1.1" : l)))).toThrow(/history/);
  });

  it("refuses a history line it cannot read", () => {
    for (const bad of ["history: yesterday | 1.0 | approved | X", "history: 2026-12-29 | 1.0 | signed | X", "history: 2026-12-29 | 1.0 | approved", "history: 2026-12-29 | one | approved | X"])
      expect(() => chapter("status: draft", bad), bad).toThrow(ChapterError);
  });

  it("says on the page where the chapter stands", () => {
    expect(bandWords(chapter("status: draft"))).toMatchObject({ approved: false, title: "Draft, not yet reviewed." });
    expect(bandWords(chapter("status: under_review"))).toMatchObject({ approved: false, title: "Under review, not yet approved." });
    expect(bandWords(chapter(...approved))).toMatchObject({ approved: true, text: "Approved by The founder on 2026-12-29 (version 1.0)." });
    expect(bandWords(chapter(...published))).toMatchObject({ approved: true, text: "Published, version 1.0. Approved by The founder on 2026-12-29." });
  });

  it("labels the chapter list only where the chapter is not yet approved", () => {
    expect(listLabel(chapter("status: draft"))).toBe("Draft");
    expect(listLabel(chapter("status: under_review"))).toBe("Under review");
    expect(listLabel(chapter(...approved))).toBeNull();
    expect(listLabel(chapter(...published))).toBeNull();
  });
});
