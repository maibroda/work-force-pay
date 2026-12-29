import { isReviewed, type Chapter } from "./chapter";

/** The words a chapter carries about its review, in one place: the Help Centre page and the PDF show them through DraftBand, and the Word file writes them itself (step M3). */
export const DRAFT_TITLE = "Draft, not yet reviewed.";
export const DRAFT_TEXT =
  "This chapter was written from the way the application works today and has not yet been checked by the founder. Where it differs from what you see on your screen, the screen is right: please say so.";

export const UNDER_REVIEW_TITLE = "Under review, not yet approved.";
export const UNDER_REVIEW_TEXT = "This chapter is being checked. Where it differs from what you see on your screen, the screen is right: please say so.";

export function reviewedLine(chapter: { reviewedBy?: string; reviewedOn?: string }): string {
  return `Reviewed by ${chapter.reviewedBy} on ${chapter.reviewedOn}.`;
}

type Standing = Pick<Chapter, "status" | "version" | "reviewedBy" | "reviewedOn">;

/** The line or band a chapter carries. A chapter that claims approval without naming who and when is shown as a draft. */
export function bandWords(c: Standing): { approved: true; text: string } | { approved: false; title: string; text: string } {
  if (!isReviewed(c)) {
    return c.status === "under_review" ? { approved: false, title: UNDER_REVIEW_TITLE, text: UNDER_REVIEW_TEXT } : { approved: false, title: DRAFT_TITLE, text: DRAFT_TEXT };
  }
  if (c.status === "approved") return { approved: true, text: `Approved by ${c.reviewedBy} on ${c.reviewedOn} (version ${c.version}).` };
  if (c.status === "published") return { approved: true, text: `Published, version ${c.version}. Approved by ${c.reviewedBy} on ${c.reviewedOn}.` };
  return { approved: true, text: reviewedLine(c) };
}

/** The label beside a chapter in the list; none once it is approved. */
export function listLabel(c: Standing): "Draft" | "Under review" | null {
  if (isReviewed(c)) return null;
  return c.status === "under_review" ? "Under review" : "Draft";
}
