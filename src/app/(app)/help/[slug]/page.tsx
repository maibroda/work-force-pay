import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { helpCentreEnabled } from "@/lib/help/switch";
import { loadChapters } from "@/lib/help/chapters";
import { canReadChapter, chaptersForRole } from "@/lib/help/access";
import { parseMarkdown } from "@/lib/help/markdown";
import { PageHeader } from "@/components/page";
import { Blocks } from "@/components/help/blocks";
import { DraftBand } from "@/components/help/draft-band";
import { HelpNotOn } from "@/components/help/not-on";

/**
 * One chapter of the manual. The check that this person's role may read it is made HERE, on the server, on every request: a client's own person who types the address of a staff
 * chapter is sent to /forbidden, not shown the text (tests/unit/help-access.test.ts pins the rule). An unknown name is a 404.
 */
export default async function HelpChapterPage({ params }: { params: Promise<{ slug: string }> }) {
  const ctx = await requirePage();
  if (!helpCentreEnabled()) return <HelpNotOn />;
  const { slug } = await params;
  const chapters = loadChapters();
  const chapter = chapters.find((c) => c.slug === slug);
  if (!chapter) notFound();
  if (!canReadChapter(ctx.role, chapter)) redirect("/forbidden");

  const readable = chaptersForRole(ctx.role, chapters);
  const at = readable.findIndex((c) => c.slug === chapter.slug);
  const prev = at > 0 ? readable[at - 1] : null;
  const next = at >= 0 && at < readable.length - 1 ? readable[at + 1] : null;

  return (
    <>
      <PageHeader title={chapter.title} description={chapter.summary} crumbs={[{ href: "/help", label: "Help" }]} />
      <article className="max-w-3xl">
        <DraftBand chapter={chapter} />
        <Blocks blocks={parseMarkdown(chapter.body)} />
        <nav className="no-print mt-10 flex justify-between border-t pt-4 text-sm">
          {prev ? (
            <Link className="text-primary underline" href={`/help/${prev.slug}`}>
              ← {prev.title}
            </Link>
          ) : (
            <span />
          )}
          {next ? (
            <Link className="text-primary underline" href={`/help/${next.slug}`}>
              {next.title} →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      </article>
    </>
  );
}
