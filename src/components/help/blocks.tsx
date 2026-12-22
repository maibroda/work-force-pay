import Link from "next/link";
import type { Block, Inline } from "@/lib/help/markdown";

/**
 * Draws the manual's tree (src/lib/help/markdown.ts) as React elements. No dangerouslySetInnerHTML anywhere: React escapes every word, and the tree can hold no markup.
 * A link inside the app is a Link; an https link opens in a new tab with no referrer.
 */
function Inlines({ items }: { items: Inline[] }) {
  return (
    <>
      {items.map((i, n) => {
        switch (i.t) {
          case "text":
            return <span key={n}>{i.v}</span>;
          case "code":
            return (
              <code key={n} className="rounded bg-muted px-1 py-0.5 text-[0.85em]">
                {i.v}
              </code>
            );
          case "strong":
            return (
              <strong key={n}>
                <Inlines items={i.c} />
              </strong>
            );
          case "em":
            return (
              <em key={n}>
                <Inlines items={i.c} />
              </em>
            );
          case "br":
            return <br key={n} />;
          case "image":
            // eslint-disable-next-line @next/next/no-img-element -- screenshots are fixed files from our own folder; no resizing service is needed
            return <img key={n} src={i.src} alt={i.alt} className="my-2 max-w-full rounded border" loading="lazy" />;
          case "link":
            return i.href.startsWith("https://") ? (
              <a key={n} href={i.href} target="_blank" rel="noopener noreferrer" className="text-primary underline">
                <Inlines items={i.c} />
              </a>
            ) : i.href.startsWith("#") ? (
              <a key={n} href={i.href} className="text-primary underline">
                <Inlines items={i.c} />
              </a>
            ) : (
              <Link key={n} href={i.href} className="text-primary underline">
                <Inlines items={i.c} />
              </Link>
            );
        }
      })}
    </>
  );
}

const HEADING: Record<number, string> = {
  1: "mt-2 text-2xl font-semibold tracking-tight",
  2: "mt-8 border-b pb-1 text-lg font-semibold",
  3: "mt-6 text-base font-semibold",
  4: "mt-4 text-sm font-semibold",
};

export function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <>
      {blocks.map((b, n) => {
        switch (b.t) {
          case "heading": {
            const Tag = (`h${b.level}`) as "h1" | "h2" | "h3" | "h4";
            return (
              <Tag key={n} id={b.id} className={`scroll-mt-20 ${HEADING[b.level]}`}>
                <Inlines items={b.c} />
              </Tag>
            );
          }
          case "p":
            return (
              <p key={n} className="mt-3 text-sm leading-relaxed">
                <Inlines items={b.c} />
              </p>
            );
          case "ul":
          case "ol": {
            const Tag = b.t;
            return (
              <Tag key={n} className={`mt-3 space-y-1 pl-5 text-sm leading-relaxed ${b.t === "ul" ? "list-disc" : "list-decimal"}`}>
                {b.items.map((it, k) => (
                  <li key={k}>
                    <Blocks blocks={it} />
                  </li>
                ))}
              </Tag>
            );
          }
          case "table":
            return (
              <div key={n} className="mt-3 overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr>
                      {b.head.map((c, k) => (
                        <th key={k} className="border-b bg-muted px-2 py-1.5 font-medium">
                          <Inlines items={c} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r, k) => (
                      <tr key={k}>
                        {r.map((c, j) => (
                          <td key={j} className="border-b px-2 py-1.5 align-top">
                            <Inlines items={c} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case "note":
            return (
              <aside key={n} role="note" className="mt-4 rounded-md border-l-4 border-sky-400 bg-sky-50 px-4 py-2 text-sky-950">
                <Blocks blocks={b.c} />
              </aside>
            );
          case "code":
            return (
              <pre key={n} className="mt-3 overflow-x-auto rounded bg-muted p-3 text-xs">
                {b.v}
              </pre>
            );
          case "hr":
            return <hr key={n} className="my-6" />;
        }
      })}
    </>
  );
}
