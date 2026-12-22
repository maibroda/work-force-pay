import { describe, expect, it } from "vitest";
import { parseMarkdown, safeHref, safeImageSrc, type Block, type Inline } from "@/lib/help/markdown";

/**
 * The Help Centre draws Markdown through a small reader of our own that produces a tree, never HTML. The same tree will feed the Word file later (step M3).
 * What matters most here: nothing a chapter contains can become live HTML, a script link or a picture from somewhere else.
 */
const text = (inl: Inline[]): string => inl.map((i) => (i.t === "text" || i.t === "code" ? i.v : i.t === "br" ? " " : i.t === "image" ? i.alt : text(i.c))).join("");

describe("blocks", () => {
  it("reads headings with levels and stable ids", () => {
    const b = parseMarkdown("# Getting started\n\n## Signing in\n\nHello.");
    expect(b[0]).toMatchObject({ t: "heading", level: 1, id: "getting-started" });
    expect(b[1]).toMatchObject({ t: "heading", level: 2, id: "signing-in" });
    expect(b[2].t).toBe("p");
  });
  it("gives two headings with the same words different ids", () => {
    const ids = parseMarkdown("## Steps\n\n## Steps").flatMap((x) => (x.t === "heading" ? [x.id] : []));
    expect(new Set(ids).size).toBe(2);
  });
  it("reads bold, italic and code inside a paragraph", () => {
    const p = parseMarkdown("A **bold** and *soft* and `code` word.")[0] as Extract<Block, { t: "p" }>;
    expect(p.c.map((i) => i.t)).toEqual(["text", "strong", "text", "em", "text", "code", "text"]);
  });
  it("reads lists, ordered and not, and nested text", () => {
    const [ul, ol] = parseMarkdown("- one\n- two\n\n1. first\n2. second") as Extract<Block, { t: "ul" | "ol" }>[];
    expect(ul.t).toBe("ul");
    expect(ul.items).toHaveLength(2);
    expect(ol.t).toBe("ol");
    expect(ol.items).toHaveLength(2);
  });
  it("reads a table with a header and rows", () => {
    const t = parseMarkdown("| Role | Does |\n|---|---|\n| Payroll Admin | Calculates |\n| Finance | Approves |")[0] as Extract<Block, { t: "table" }>;
    expect(t.t).toBe("table");
    expect(t.head.map(text)).toEqual(["Role", "Does"]);
    expect(t.rows).toHaveLength(2);
    expect(text(t.rows[1][0])).toBe("Finance");
  });
  it("turns a block quote into a note", () => {
    const n = parseMarkdown("> **Note.** Two people are always needed.")[0];
    expect(n.t).toBe("note");
  });
});

describe("nothing a chapter says can become live HTML", () => {
  it("keeps a raw script tag as plain words", () => {
    const blocks = parseMarkdown("Before <script>alert(1)</script> after");
    const json = JSON.stringify(blocks);
    expect(blocks[0].t).toBe("p");
    // it survives only as text: no node type can carry markup
    for (const n of JSON.parse(json) as unknown[]) expect(JSON.stringify(n)).not.toMatch(/"t":"html"/);
    expect(text((blocks[0] as Extract<Block, { t: "p" }>).c)).toContain("<script>");
  });
  it("keeps a raw html block as plain words", () => {
    const b = parseMarkdown('<div onclick="x()">hi</div>');
    expect(b.every((x) => x.t === "p" || x.t === "code")).toBe(true);
  });
  it("drops the address of a javascript: link and keeps its words", () => {
    const p = parseMarkdown("[click](javascript:alert(1))")[0] as Extract<Block, { t: "p" }>;
    expect(p.c.some((i) => i.t === "link")).toBe(false);
    expect(text(p.c)).toContain("click");
  });
  it("allows a link inside the app, a link to a section, and an https link", () => {
    expect(safeHref("/help/getting-started")).toBe("/help/getting-started");
    expect(safeHref("#signing-in")).toBe("#signing-in");
    expect(safeHref("https://example.org/a")).toBe("https://example.org/a");
  });
  it("refuses other addresses: javascript, data, protocol-relative, plain http, mailto", () => {
    for (const h of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "//evil.example/x", "http://example.org", "mailto:a@b.test", "vbscript:x", "", " /help"]) expect(safeHref(h), h).toBeNull();
  });
  it("allows a picture only from the manual's own picture folder", () => {
    expect(safeImageSrc("/manual/img/payroll-run.png")).toBe("/manual/img/payroll-run.png");
    for (const s of ["https://evil.example/x.png", "//evil.example/x.png", "/manual/img/../../etc/passwd", "/other/x.png", "/manual/img/x.exe", "data:image/png;base64,AAAA", "/manual/img/"]) expect(safeImageSrc(s), s).toBeNull();
  });
  it("shows a picture with an unsafe address as its words only", () => {
    const p = parseMarkdown("![A screen](https://evil.example/x.png)")[0] as Extract<Block, { t: "p" }>;
    expect(p.c.some((i) => i.t === "image")).toBe(false);
    expect(text(p.c)).toContain("A screen");
  });
  it("keeps a picture from the manual folder", () => {
    const p = parseMarkdown("![A screen](/manual/img/a.png)")[0] as Extract<Block, { t: "p" }>;
    expect(p.c[0]).toMatchObject({ t: "image", src: "/manual/img/a.png", alt: "A screen" });
  });
});
