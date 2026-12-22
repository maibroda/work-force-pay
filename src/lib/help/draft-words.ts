/** The words a chapter carries about its review, in one place: the Help Centre page and the PDF show them through DraftBand, and the Word file writes them itself (step M3). */
export const DRAFT_TITLE = "Draft, not yet reviewed.";
export const DRAFT_TEXT =
  "This chapter was written from the way the application works today and has not yet been checked by the founder. Where it differs from what you see on your screen, the screen is right: please say so.";

export function reviewedLine(chapter: { reviewedBy?: string; reviewedOn?: string }): string {
  return `Reviewed by ${chapter.reviewedBy} on ${chapter.reviewedOn}.`;
}
