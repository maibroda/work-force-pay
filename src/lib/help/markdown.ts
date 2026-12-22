import { Lexer, type Token, type Tokens } from "marked";

/**
 * Markdown to a small tree, never to HTML (plan docs/plans/user-manual.md, section 5). `marked` only READS the text into tokens; this file keeps the few kinds we allow and drops
 * the rest, so a chapter can never carry live HTML, a script address or a picture from another site. The page draws the tree as React elements (React escapes text), and the Word
 * file (step M3) will draw the same tree. Raw HTML in a chapter survives only as plain words, and a test fails the build on it anyway (content-rules.ts).
 */
export type Inline =
  | { t: "text"; v: string }
  | { t: "code"; v: string }
  | { t: "strong"; c: Inline[] }
  | { t: "em"; c: Inline[] }
  | { t: "link"; href: string; c: Inline[] }
  | { t: "image"; src: string; alt: string }
  | { t: "br" };

export type Block =
  | { t: "heading"; level: 1 | 2 | 3 | 4; id: string; c: Inline[] }
  | { t: "p"; c: Inline[] }
  | { t: "ul" | "ol"; items: Block[][] }
  | { t: "table"; head: Inline[][]; rows: Inline[][][] }
  | { t: "note"; c: Block[] }
  | { t: "code"; v: string }
  | { t: "hr" };

/** An address a chapter may link to: a page of this app, a section of the same chapter, or an https address. Everything else (javascript:, data:, //host, http:, mailto:) is refused. */
export function safeHref(href: string): string | null {
  if (!href || href !== href.trim()) return null;
  if (href.startsWith("//")) return null;
  if (href.startsWith("/") || href.startsWith("#")) return /^[\/#A-Za-z0-9\-._~%?=&:@!$'()*+,;]*$/.test(href) ? href : null;
  if (/^https:\/\/[^\s/]+[^\s]*$/i.test(href)) return href;
  return null;
}

/** A picture a chapter may show: only a file in the manual's own picture folder (public/manual/img), a png, jpg, webp or svg, with no path tricks. */
export function safeImageSrc(src: string): string | null {
  return /^\/manual\/img\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g|webp|svg)$/i.test(src) && !src.includes("..") ? src : null;
}

const plain = (inl: Inline[]): string => inl.map((i) => (i.t === "text" || i.t === "code" ? i.v : i.t === "image" ? i.alt : i.t === "br" ? " " : i.t === "strong" || i.t === "em" || i.t === "link" ? plain(i.c) : "")).join("");

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "section";
}

function inline(tokens: Token[] | undefined): Inline[] {
  const out: Inline[] = [];
  const push = (i: Inline) => {
    const last = out[out.length - 1];
    if (i.t === "text" && last?.t === "text") last.v += i.v;
    else out.push(i);
  };
  for (const tk of tokens ?? []) {
    switch (tk.type) {
      case "text":
      case "escape": {
        const t = tk as Tokens.Text | Tokens.Escape;
        if ("tokens" in t && t.tokens?.length) inline(t.tokens).forEach(push);
        else push({ t: "text", v: t.text });
        break;
      }
      case "strong":
        out.push({ t: "strong", c: inline((tk as Tokens.Strong).tokens) });
        break;
      case "em":
        out.push({ t: "em", c: inline((tk as Tokens.Em).tokens) });
        break;
      case "del":
        inline((tk as Tokens.Del).tokens).forEach(push);
        break;
      case "codespan":
        out.push({ t: "code", v: (tk as Tokens.Codespan).text });
        break;
      case "br":
        out.push({ t: "br" });
        break;
      case "link": {
        const l = tk as Tokens.Link;
        const href = safeHref(l.href);
        const kids = inline(l.tokens);
        if (href) out.push({ t: "link", href, c: kids });
        else kids.forEach(push); // an unsafe address keeps its words and loses the link
        break;
      }
      case "image": {
        const im = tk as Tokens.Image;
        const src = safeImageSrc(im.href);
        if (src) out.push({ t: "image", src, alt: im.text });
        else push({ t: "text", v: im.text });
        break;
      }
      case "html":
        push({ t: "text", v: (tk as Tokens.HTML).text }); // raw HTML is kept as words, never as markup
        break;
      default:
        if ("raw" in tk && typeof tk.raw === "string") push({ t: "text", v: tk.raw });
    }
  }
  return out;
}

function blocks(tokens: Token[], used: Map<string, number>): Block[] {
  const out: Block[] = [];
  for (const tk of tokens) {
    switch (tk.type) {
      case "space":
        break;
      case "heading": {
        const h = tk as Tokens.Heading;
        const c = inline(h.tokens);
        const base = slugify(plain(c));
        const n = used.get(base) ?? 0;
        used.set(base, n + 1);
        out.push({ t: "heading", level: Math.min(Math.max(h.depth, 1), 4) as 1 | 2 | 3 | 4, id: n ? `${base}-${n + 1}` : base, c });
        break;
      }
      case "paragraph":
        out.push({ t: "p", c: inline((tk as Tokens.Paragraph).tokens) });
        break;
      case "text": // a loose line at block level (inside a list item)
        out.push({ t: "p", c: inline((tk as Tokens.Text).tokens ?? [tk]) });
        break;
      case "list": {
        const l = tk as Tokens.List;
        out.push({ t: l.ordered ? "ol" : "ul", items: l.items.map((it) => blocks(it.tokens, used)) });
        break;
      }
      case "table": {
        const t = tk as Tokens.Table;
        out.push({ t: "table", head: t.header.map((c) => inline(c.tokens)), rows: t.rows.map((r) => r.map((c) => inline(c.tokens))) });
        break;
      }
      case "blockquote":
        out.push({ t: "note", c: blocks((tk as Tokens.Blockquote).tokens, used) });
        break;
      case "code":
        out.push({ t: "code", v: (tk as Tokens.Code).text });
        break;
      case "hr":
        out.push({ t: "hr" });
        break;
      case "html":
        out.push({ t: "p", c: [{ t: "text", v: (tk as Tokens.HTML).text.trim() }] });
        break;
      default:
        break;
    }
  }
  return out;
}

export function parseMarkdown(src: string): Block[] {
  return blocks(new Lexer({ gfm: true }).lex(src.replace(/\r\n/g, "\n")), new Map());
}

/** The plain words of a block list, for search. */
export function blocksToText(bs: Block[]): string {
  const parts: string[] = [];
  const walk = (list: Block[]) => {
    for (const b of list) {
      if (b.t === "heading" || b.t === "p") parts.push(plain(b.c));
      else if (b.t === "ul" || b.t === "ol") b.items.forEach(walk);
      else if (b.t === "table") [b.head, ...b.rows].forEach((row) => parts.push(row.map(plain).join(" ")));
      else if (b.t === "note") walk(b.c);
      else if (b.t === "code") parts.push(b.v);
    }
  };
  walk(bs);
  return parts.join("\n");
}
