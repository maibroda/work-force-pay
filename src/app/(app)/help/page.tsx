import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { helpCentreEnabled } from "@/lib/help/switch";
import { loadChapters } from "@/lib/help/chapters";
import { chaptersForRole, chaptersForYou } from "@/lib/help/access";
import { listDownloads } from "@/lib/help/downloads";
import { AUDIENCE_LABELS, audiencesFor } from "@/lib/help/audiences";
import { listLabel } from "@/lib/help/draft-words";
import { blocksToText, parseMarkdown } from "@/lib/help/markdown";
import { PageHeader, Section, Empty } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { HelpNotOn } from "@/components/help/not-on";

/**
 * The Help Centre (docs/plans/user-manual.md, M1). Read-only text for anyone signed in; it opens on the chapters for your role, with a link to the whole manual and a plain search.
 * It is OFF unless HELP_CENTRE=on. What you may open is decided on the server (src/lib/help/access.ts): a client's people are never offered, and never served, a staff chapter.
 */
export default async function HelpPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage();
  if (!helpCentreEnabled()) return <HelpNotOn />;
  const sp = await searchParams;
  const all = sp.view === "all";
  const q = (sp.q ?? "").trim().slice(0, 80).toLowerCase();

  const chapters = loadChapters();
  let list = all ? chaptersForRole(ctx.role, chapters) : chaptersForYou(ctx.role, chapters);
  if (q) list = list.filter((c) => `${c.title}\n${c.summary}\n${blocksToText(parseMarkdown(c.body))}`.toLowerCase().includes(q));
  const mine = audiencesFor(ctx.role);
  // offered only when built, and only what this person may have; the download address checks again (src/lib/help/downloads.ts)
  const downloads = listDownloads(ctx.role, chapters);
  const shown = all ? downloads : downloads.filter((d) => d.file === "manual-full" || mine.some((a) => d.file === `manual-${a.replace(/_/g, "-")}`));

  return (
    <>
      <PageHeader
        title="Help"
        description={all ? "The whole manual, every chapter you may read." : mine.length ? `Chapters for your role: ${mine.map((a) => AUDIENCE_LABELS[a]).join("; ")}.` : "Chapters for everyone who uses WorkforcePay."}
        actions={
          <Link className="text-sm text-primary underline" href={all ? "/help" : "/help?view=all"}>
            {all ? "Show only the chapters for my role" : "Show the whole manual"}
          </Link>
        }
      />
      <form action="/help" method="get" className="mb-4 flex flex-wrap items-center gap-2">
        {all && <input type="hidden" name="view" value="all" />}
        <label className="sr-only" htmlFor="help-q">
          Search the manual
        </label>
        <input id="help-q" name="q" defaultValue={sp.q ?? ""} maxLength={80} placeholder="Search the manual" className="h-9 w-72 max-w-full rounded-md border bg-background px-3 text-sm" />
        <button type="submit" className="h-9 rounded-md border px-3 text-sm hover:bg-muted">
          Search
        </button>
      </form>
      <Section title={q ? `Chapters containing "${sp.q?.trim().slice(0, 80)}"` : "Chapters"}>
        {list.length === 0 ? (
          <Empty>{q ? "No chapter matches that search." : "There is no chapter for your role yet."}</Empty>
        ) : (
          <ul className="divide-y" data-testid="chapter-list">
            {list.map((c) => (
              <li key={c.slug} className="py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/help/${c.slug}`} className="font-medium text-primary underline">
                    {c.title}
                  </Link>
                  {listLabel(c) && <Badge>{listLabel(c)}</Badge>}
                </div>
                <p className="mt-0.5 text-sm text-muted-foreground">{c.summary}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {shown.length > 0 && (
        <Section title="Download the manual">
          <ul className="divide-y" data-testid="manual-downloads">
            {shown.map((d) => (
              <li key={d.file} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-sm">
                  {d.subtitle}
                  <span className="block text-xs text-muted-foreground">
                    Built on {d.builtOn} from version {d.version}
                  </span>
                </span>
                <span className="flex gap-3 text-sm">
                  {d.formats.map((f) => (
                    <a key={f} className="text-primary underline" href={`/api/help/manual/${d.file}.${f}`} download>
                      {f === "pdf" ? "PDF" : "Word"}
                      <span className="sr-only">: {d.subtitle}</span>
                    </a>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}
