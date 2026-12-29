import type { Chapter } from "@/lib/help/chapter";
import { bandWords } from "@/lib/help/draft-words";

/**
 * What every chapter carries about its standing: a band until it is approved (the founder's answer 3 of 2026-12-19: only he marks a chapter approved), then one line naming who and when.
 * The PDF and Word files carry the same words (step M3).
 */
export function DraftBand({ chapter }: { chapter: Pick<Chapter, "status" | "version" | "reviewedBy" | "reviewedOn"> }) {
  const words = bandWords(chapter);
  if (words.approved) {
    return (
      <p data-testid="reviewed-note" className="mb-4 text-xs text-muted-foreground">
        {words.text}
      </p>
    );
  }
  return (
    <div data-testid="draft-band" role="status" className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
      <strong>{words.title}</strong> {words.text}
    </div>
  );
}
