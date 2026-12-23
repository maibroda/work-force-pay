/**
 * The Word file (plan docs/plans/user-manual.md, section 5): the same tree the Help Centre draws, written as real Word headings, lists, tables and pictures (not a picture of a page).
 * The `docx` library writes the file; it is a build-time dependency only and is never loaded by the app.
 */
import {
  AlignmentType,
  Bookmark,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  HeadingLevel,
  ImageRun,
  InternalHyperlink,
  LevelFormat,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type ParagraphChild,
} from "docx";
import { isReviewed, type Chapter } from "../../src/lib/help/chapter";
import { parseMarkdown, type Block, type Inline } from "../../src/lib/help/markdown";
import { forPrint, readPicture, type Book, type BuildInfo } from "./book";
import { DRAFT_TEXT, DRAFT_TITLE, reviewedLine } from "../../src/lib/help/draft-words";

/** A4 with one-inch margins: the text is 9026 twentieths of a point wide, about 600 screen pixels. */
const TEXT_TWIPS = 9026;
const TEXT_PIXELS = 600;
const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4] as const;
const LINE = { style: BorderStyle.SINGLE, size: 4, color: "D1D5DB" } as const;

interface Style {
  bold?: boolean;
  italics?: boolean;
  font?: string;
  /** A named Word style: "Hyperlink" makes a link look like one. */
  style?: string;
}

/** Where a paragraph sits: inside a list item or a note it takes that item's number or that note's bar. */
interface Place {
  list?: { reference: "bullets" | "numbers"; level: number; instance: number };
  indent?: number;
  note?: boolean;
}

interface State {
  publicDir: string;
  anchors: Map<string, string>;
  numberedLists: number;
  pictures: number;
}

/** Word allows only short names without hyphens for bookmarks, so each section gets a number. */
function anchor(state: State, id: string): string {
  let name = state.anchors.get(id);
  if (!name) state.anchors.set(id, (name = `section${state.anchors.size + 1}`));
  return name;
}

function picture(state: State, src: string, alt: string): ImageRun {
  const data = readPicture(src, state.publicDir);
  if (!/\.png$/i.test(src) || data.readUInt32BE(12) !== 0x49484452) throw new Error(`The Word file takes PNG pictures only: ${src}`);
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  const scale = Math.min(1, TEXT_PIXELS / width);
  const name = `picture${++state.pictures}`;
  return new ImageRun({ type: "png", data, transformation: { width: Math.round(width * scale), height: Math.round(height * scale) }, altText: { name, title: alt, description: alt } });
}

function runs(state: State, items: Inline[], style: Style = {}): ParagraphChild[] {
  return items.flatMap((i): ParagraphChild[] => {
    switch (i.t) {
      case "text":
        return [new TextRun({ ...style, text: i.v })];
      case "code":
        return [new TextRun({ ...style, text: i.v, font: "Consolas" })];
      case "strong":
        return runs(state, i.c, { ...style, bold: true });
      case "em":
        return runs(state, i.c, { ...style, italics: true });
      case "br":
        return [new TextRun({ ...style, break: 1 })];
      case "image":
        return [picture(state, i.src, i.alt)];
      case "link": {
        const children = runs(state, i.c, { ...style, style: "Hyperlink" });
        return i.href.startsWith("#") ? [new InternalHyperlink({ anchor: anchor(state, i.href.slice(1)), children })] : [new ExternalHyperlink({ link: i.href, children })];
      }
    }
  });
}

function paragraph(children: ParagraphChild[], place: Place): Paragraph {
  return new Paragraph({
    children,
    spacing: { after: 120 },
    ...(place.list ? { numbering: place.list } : {}),
    ...(!place.list && place.indent ? { indent: { left: place.indent } } : {}),
    ...(place.note ? { border: { left: { style: BorderStyle.SINGLE, size: 24, color: "38BDF8", space: 8 } }, shading: { type: ShadingType.CLEAR, color: "auto", fill: "F0F9FF" } } : {}),
  });
}

function body(state: State, blocks: Block[], place: Place = {}): (Paragraph | Table)[] {
  return blocks.flatMap((b): (Paragraph | Table)[] => {
    switch (b.t) {
      case "heading":
        return [new Paragraph({ heading: HEADINGS[b.level - 1], children: [new Bookmark({ id: anchor(state, b.id), children: runs(state, b.c) })] })];
      case "p":
        return [paragraph(runs(state, b.c), place)];
      case "ul":
      case "ol": {
        const level = place.list ? place.list.level + 1 : 0;
        // every numbered list is its own instance, so it starts again at 1
        const list = { reference: b.t === "ul" ? ("bullets" as const) : ("numbers" as const), level, instance: b.t === "ol" ? ++state.numberedLists : 0 };
        return b.items.flatMap((item) => {
          const [first, ...rest] = item;
          const head = first ? body(state, [first], { ...place, list }) : [];
          return [...head, ...body(state, rest, { note: place.note, indent: 720 * (level + 1), list: undefined })].concat();
        });
      }
      case "table": {
        const columns = Math.max(b.head.length, 1);
        const width = Math.floor(TEXT_TWIPS / columns);
        const row = (cells: Inline[][], head: boolean) =>
          new TableRow({
            tableHeader: head,
            cantSplit: true,
            children: cells.map(
              (c) =>
                new TableCell({
                  width: { size: width, type: WidthType.DXA },
                  margins: { top: 60, bottom: 60, left: 100, right: 100 },
                  ...(head ? { shading: { type: ShadingType.CLEAR, color: "auto", fill: "F3F4F6" } } : {}),
                  children: [new Paragraph({ children: runs(state, c, head ? { bold: true } : {}) })],
                }),
            ),
          });
        return [
          new Table({
            width: { size: width * columns, type: WidthType.DXA },
            columnWidths: Array<number>(columns).fill(width),
            borders: { top: LINE, bottom: LINE, left: LINE, right: LINE, insideHorizontal: LINE, insideVertical: LINE },
            rows: [row(b.head, true), ...b.rows.map((r) => row(r, false))],
          }),
          new Paragraph({ children: [] }),
        ];
      }
      case "note":
        return body(state, b.c, { ...place, note: true });
      case "code":
        return b.v.split("\n").map((line) => new Paragraph({ children: [new TextRun({ text: line, font: "Consolas", size: 19 })], shading: { type: ShadingType.CLEAR, color: "auto", fill: "F3F4F6" } }));
      case "hr":
        return [new Paragraph({ children: [], border: { bottom: LINE } })];
    }
  });
}

function status(chapter: Chapter): Paragraph {
  if (isReviewed(chapter)) return new Paragraph({ children: [new TextRun({ text: reviewedLine(chapter), size: 18, color: "4B5563" })], spacing: { after: 160 } });
  const edge = { style: BorderStyle.SINGLE, size: 6, color: "FCD34D", space: 4 } as const;
  return new Paragraph({
    children: [new TextRun({ text: DRAFT_TITLE, bold: true }), new TextRun({ text: ` ${DRAFT_TEXT}` })],
    border: { top: edge, bottom: edge, left: edge, right: edge },
    shading: { type: ShadingType.CLEAR, color: "auto", fill: "FFFBEB" },
    spacing: { before: 200, after: 200 },
  });
}

export async function bookDocx(book: Book, info: BuildInfo): Promise<Buffer> {
  const state: State = { publicDir: info.publicDir, anchors: new Map(), numberedLists: 0, pictures: 0 };
  const cover: Paragraph[] = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun("WorkforcePay user manual")] }),
    new Paragraph({ children: [new TextRun(book.subtitle)] }),
    new Paragraph({ children: [new TextRun(`Built on ${info.builtOn} from version ${info.version}. All names and figures are invented.`)], spacing: { after: 320 } }),
    new Paragraph({ children: [new TextRun({ text: "Contents", bold: true, size: 28 })] }),
    ...book.chapters.map((c) => new Paragraph({ children: [new InternalHyperlink({ anchor: anchor(state, c.slug), children: [new TextRun({ text: c.title, style: "Hyperlink" })] })], numbering: { reference: "bullets", level: 0 } })),
  ];
  const chapters = book.chapters.flatMap((c) => [
    new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: true, children: [new Bookmark({ id: anchor(state, c.slug), children: [new TextRun(c.title)] })] }),
    status(c),
    ...body(state, forPrint(parseMarkdown(c.body), c)),
  ]);

  const levels = (format: (typeof LevelFormat)[keyof typeof LevelFormat], text: (n: number) => string) =>
    [0, 1, 2, 3].map((level) => ({ level, format, text: text(level), alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } } }));
  const doc = new Document({
    creator: "WorkforcePay",
    lastModifiedBy: "WorkforcePay",
    title: `WorkforcePay user manual: ${book.subtitle}`,
    styles: {
      default: {
        document: { run: { font: "Calibri", size: 21 } },
        heading2: { paragraph: { spacing: { before: 280, after: 120 } } },
        heading3: { paragraph: { spacing: { before: 200, after: 80 } } },
      },
    },
    numbering: {
      config: [
        { reference: "bullets", levels: levels(LevelFormat.BULLET, () => "•") },
        { reference: "numbers", levels: levels(LevelFormat.DECIMAL, (n) => `%${n + 1}.`) },
      ],
    },
    sections: [
      {
        properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } },
        footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: ["Page ", PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES], size: 16, color: "6B7280" })] })] }) },
        children: [...cover, ...chapters],
      },
    ],
  });
  return Packer.toBuffer(doc);
}
