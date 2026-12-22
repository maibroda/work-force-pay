import { isReviewed, type Chapter } from "@/lib/help/chapter";

/**
 * The band every chapter carries until the founder marks it reviewed (his answer 3 of 2026-12-19). A chapter is "reviewed" only when its header names who and when; the PDF and Word
 * files carry the same band (step M3).
 */
export function DraftBand({ chapter }: { chapter: Pick<Chapter, "status" | "reviewedBy" | "reviewedOn"> }) {
  if (isReviewed(chapter)) {
    return (
      <p data-testid="reviewed-note" className="mb-4 text-xs text-muted-foreground">
        Reviewed by {chapter.reviewedBy} on {chapter.reviewedOn}.
      </p>
    );
  }
  return (
    <div data-testid="draft-band" role="status" className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
      <strong>Draft, not yet reviewed.</strong> This chapter was written from the way the application works today and has not yet been checked by the founder. Where it differs from what you see on your screen, the screen is right: please say so.
    </div>
  );
}
