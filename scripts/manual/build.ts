/**
 * `npm run manual:build`: writes the manual as PDF and Word files from the chapters in docs/manual/chapters (plan docs/plans/user-manual.md, step M3): the whole manual and one
 * booklet per audience, into dist/manual (not committed: the founder's answer 5 is that the files are built at a release).
 *
 *   --only manual-full    one file only
 *   --no-pdf              Word files only (the pages for the PDFs are still made, so a broken chapter is still found)
 *   --out <folder>        somewhere other than dist/manual
 *
 * It reads the chapters and the pictures and nothing else: no database, no .env, no network.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { loadChapters } from "../../src/lib/help/chapters";
import { MANIFEST_FILE, readManifest, type ManualManifest } from "../../src/lib/help/downloads";
import { assertClean, booksFor, type BuildInfo } from "./book";
import { findChrome } from "./chrome";
import { bookDocx } from "./docx-writer";
import { bookHtml } from "./print-html";

const ROOT = path.resolve(__dirname, "../..");

/** The commit the files were built from, so a printed copy can be traced. It says so when the chapters or pictures had changes that are not committed. */
function version(): string {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    const commit = git("rev-parse", "--short", "HEAD");
    return git("status", "--porcelain", "--", "docs/manual", "public/manual") ? `${commit} with uncommitted changes` : commit;
  } catch {
    return "unknown";
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const value = (flag: string) => {
    const at = args.indexOf(flag);
    if (at < 0) return undefined;
    const v = args[at + 1];
    if (!v || v.startsWith("--")) throw new Error(`${flag} needs a value.`);
    args.splice(at, 2);
    return v;
  };
  const only = value("--only");
  const out = path.resolve(ROOT, value("--out") ?? "dist/manual");
  const unknown = args.filter((a) => a !== "--no-pdf");
  if (unknown.length) throw new Error(`Unknown option: ${unknown.join(" ")}`);
  const pdf = !args.includes("--no-pdf");

  const chapters = loadChapters(path.join(ROOT, "docs", "manual", "chapters"));
  assertClean(chapters);
  const all = booksFor(chapters);
  const books = only ? all.filter((b) => b.file === only) : all;
  if (!books.length) throw new Error(only ? `There is no file called ${only}. There are: ${all.map((b) => b.file).join(", ")}.` : "There are no chapters.");

  const info: BuildInfo = { builtOn: new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date()), version: version(), publicDir: path.join(ROOT, "public") };
  fs.mkdirSync(out, { recursive: true });
  // a file left from an earlier build would look current: remove our own before writing all of them
  if (!only) for (const f of fs.readdirSync(out)) if (/^manual-[a-z-]+\.(pdf|docx)$/.test(f) || f === MANIFEST_FILE) fs.rmSync(path.join(out, f));
  // the record of what is in each file, which the Help Centre decides downloads from (src/lib/help/downloads.ts). A file being rebuilt is taken off it first and put back only when
  // it is written, so a build that stops half way offers nothing it did not finish
  const manifest: ManualManifest = only ? readManifest(out) : { books: {} };
  for (const b of books) delete manifest.books[b.file];
  const record = () => fs.writeFileSync(path.join(out, MANIFEST_FILE), JSON.stringify(manifest, null, 2));
  record();

  const browser = pdf ? await (await import("@playwright/test")).chromium.launch({ executablePath: findChrome() }) : null;
  try {
    for (const book of books) {
      const html = bookHtml(book, info);
      fs.writeFileSync(path.join(out, `${book.file}.docx`), await bookDocx(book, info));
      if (browser) {
        const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
        const page = await context.newPage();
        await page.setContent(html, { waitUntil: "load" });
        // no test opens a PDF, so the build itself refuses to print a page whose picture did not draw
        const blank = await page.locator("img").evaluateAll((all) => all.filter((i) => !(i as HTMLImageElement).complete || !(i as HTMLImageElement).naturalWidth).length);
        if (blank) throw new Error(`${book.file}: ${blank} picture(s) did not load, so no PDF was made.`);
        // Chrome is asked for the whole file in one answer. Playwright's page.pdf reads it back in pieces, and that step failed here ("IO.read: Read failed") as soon as a page held a picture.
        const devtools = await context.newCDPSession(page);
        const { data } = await devtools.send("Page.printToPDF", {
          printBackground: true,
          // A4 and 18 mm margins, in inches
          paperWidth: 8.27,
          paperHeight: 11.69,
          marginTop: 0.709,
          marginBottom: 0.709,
          marginLeft: 0.709,
          marginRight: 0.709,
          displayHeaderFooter: true,
          headerTemplate: "<span></span>",
          footerTemplate: '<div style="width:100%;text-align:center;font-size:8px;color:#6b7280">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
        });
        fs.writeFileSync(path.join(out, `${book.file}.pdf`), Buffer.from(data, "base64"));
        await context.close();
      }
      manifest.books[book.file] = {
        subtitle: book.subtitle,
        builtOn: info.builtOn,
        version: info.version,
        formats: browser ? ["pdf", "docx"] : ["docx"],
        chapters: book.chapters.map((c) => ({ slug: c.slug, audiences: c.audiences })),
      };
      record();
      console.log(`${book.file}: ${book.chapters.length} chapter(s)${browser ? ", PDF and Word" : ", Word"}`);
    }
  } finally {
    await browser?.close();
  }
  console.log(`Written to ${out}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
