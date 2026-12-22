/**
 * The page the PDF is printed from (plan docs/plans/user-manual.md, section 5): the SAME components that draw a chapter in the Help Centre, written to one self-contained file.
 * Pictures are held inside the page and nothing is fetched. The app's styles are not available outside the app, so the few element styles below stand in for them.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { Blocks } from "../../src/components/help/blocks";
import { DraftBand } from "../../src/components/help/draft-band";
import { parseMarkdown, type Block, type Inline } from "../../src/lib/help/markdown";
import { forPrint, readPicture, type Book, type BuildInfo } from "./book";

const CSS = `
  body { font-family: "Segoe UI", Arial, Helvetica, sans-serif; font-size: 10.5pt; line-height: 1.5; color: #111827; margin: 0; }
  h1 { font-size: 20pt; margin: 0 0 10pt; }
  h2 { font-size: 13.5pt; margin: 18pt 0 4pt; padding-bottom: 3pt; border-bottom: 1px solid #d1d5db; }
  h3 { font-size: 11.5pt; margin: 14pt 0 4pt; }
  h4 { font-size: 10.5pt; margin: 10pt 0 4pt; }
  h1, h2, h3, h4 { break-after: avoid; }
  p, ul, ol { margin: 6pt 0; }
  img { display: block; max-width: 100%; margin: 8pt 0; border: 1px solid #d1d5db; break-inside: avoid; }
  table { width: 100%; border-collapse: collapse; margin: 8pt 0; }
  th, td { border: 1px solid #d1d5db; padding: 4pt 6pt; text-align: left; vertical-align: top; }
  th { background: #f3f4f6; }
  tr { break-inside: avoid; }
  aside { margin: 10pt 0; padding: 4pt 10pt; border-left: 3pt solid #38bdf8; background: #f0f9ff; break-inside: avoid; }
  code, pre { font-family: Consolas, "Courier New", monospace; font-size: 9.5pt; background: #f3f4f6; }
  pre { padding: 6pt; white-space: pre-wrap; }
  a { color: #1d4ed8; }
  [data-testid="draft-band"] { margin: 0 0 10pt; padding: 6pt 10pt; border: 1px solid #fcd34d; background: #fffbeb; }
  [data-testid="reviewed-note"] { font-size: 9pt; color: #4b5563; }
  .cover { padding-top: 60pt; }
  .cover p { color: #4b5563; }
  .chapter { break-before: page; }
`;

function withPictures(blocks: Block[], publicDir: string): Block[] {
  const inline = (items: Inline[]): Inline[] =>
    items.map((i) => {
      if (i.t === "image") {
        const type = /\.png$/i.test(i.src) ? "png" : /\.jpe?g$/i.test(i.src) ? "jpeg" : /\.webp$/i.test(i.src) ? "webp" : "svg+xml";
        return { ...i, src: `data:image/${type};base64,${readPicture(i.src, publicDir).toString("base64")}` };
      }
      return "c" in i ? { ...i, c: inline(i.c) } : i;
    });
  return blocks.map((b) => {
    if (b.t === "heading" || b.t === "p") return { ...b, c: inline(b.c) };
    if (b.t === "ul" || b.t === "ol") return { ...b, items: b.items.map((it) => withPictures(it, publicDir)) };
    if (b.t === "table") return { ...b, head: b.head.map(inline), rows: b.rows.map((r) => r.map(inline)) };
    if (b.t === "note") return { ...b, c: withPictures(b.c, publicDir) };
    return b;
  });
}

function Manual({ book, info }: { book: Book; info: BuildInfo }) {
  return (
    <>
      <section className="cover">
        <h1>WorkforcePay user manual</h1>
        <p>{book.subtitle}</p>
        <p>
          Built on {info.builtOn} from version {info.version}. All names and figures are invented.
        </p>
        <h2>Contents</h2>
        <ul>
          {book.chapters.map((c) => (
            <li key={c.slug}>
              <a href={`#${c.slug}`}>{c.title}</a>
            </li>
          ))}
        </ul>
      </section>
      {book.chapters.map((c) => (
        <section key={c.slug} className="chapter" id={c.slug}>
          <h1>{c.title}</h1>
          <DraftBand chapter={c} />
          <Blocks blocks={withPictures(forPrint(parseMarkdown(c.body), c), info.publicDir)} />
        </section>
      ))}
    </>
  );
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function bookHtml(book: Book, info: BuildInfo): string {
  // the web page loads a picture when it is scrolled to; a printed page is never scrolled, so here every picture loads at once
  const pages = renderToStaticMarkup(<Manual book={book} info={info} />).replace(/ loading="lazy"/g, "");
  return `<!DOCTYPE html>\n<html lang="en-GB"><head><meta charset="utf-8"><title>${escape(`WorkforcePay user manual: ${book.subtitle}`)}</title><style>${CSS}</style></head><body>${pages}</body></html>`;
}
