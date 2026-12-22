/**
 * Cheap guards that keep the manual's pictures honest without needing a browser (plan section 6):
 *   1. every route in the picture manifest is a real page;
 *   2. the role named for each picture may really open that page (the same can() the app uses);
 *   3. every image cited by a chapter exists, every manifest picture has its file, and every file has a manifest entry.
 * What no test can promise is that a picture still LOOKS like the page; for that the capture log records the commit
 * and date of each picture, and `manual:shots` lists the pictures whose page changed since.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { can } from "../../src/lib/auth/permissions";
import { checkChapterText } from "../../src/lib/help/content-rules";
import { discoverPages } from "../../scripts/routes";
import { PUBLIC_ROUTES, SHOTS, VIEWPORT } from "../../scripts/manual/manifest";

const ROOT = path.resolve(__dirname, "..", "..");
const IMG_DIR = path.join(ROOT, "public", "manual", "img");
const CHAPTER_DIR = path.join(ROOT, "docs", "manual", "chapters");
const LOG = path.join(ROOT, "docs", "manual", "shots-log.json");
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("the picture manifest", () => {
  it("has the first ten pictures, each with a unique lowercase id", () => {
    expect(SHOTS.length).toBeGreaterThanOrEqual(10);
    const ids = SHOTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id, id).toMatch(/^[a-z][a-z0-9-]*$/);
  });

  it("uses one fixed window size for every picture", () => {
    expect(VIEWPORT).toEqual({ width: expect.any(Number), height: expect.any(Number) });
    expect(VIEWPORT.width).toBeGreaterThanOrEqual(1024);
  });

  it("names only pages that exist (guard 1)", () => {
    const pages = new Map(discoverPages().map((p) => [p.route, p]));
    for (const s of SHOTS) {
      if (PUBLIC_ROUTES.includes(s.route)) continue;
      expect(pages.has(s.route), `${s.id}: ${s.route} is not a page`).toBe(true);
      expect(pages.get(s.route)!.dynamic, `${s.id}: ${s.route} is a detail page; a picture of one needs a named setup`).toBe(false);
    }
  });

  it("names a role that may open the page (guard 2)", () => {
    const pages = new Map(discoverPages().map((p) => [p.route, p]));
    for (const s of SHOTS) {
      if (PUBLIC_ROUTES.includes(s.route)) {
        expect(s.role, `${s.id}: a public page is photographed signed out`).toBeNull();
        continue;
      }
      expect(s.role, `${s.id}: a signed-in page needs a role`).not.toBeNull();
      const perm = pages.get(s.route)!.perm;
      expect(perm, `${s.id}: ${s.route} decides access by its own code; the test cannot check the role, so pick another page`).not.toBe("custom");
      if (perm !== null && perm !== "custom") expect(can(s.role!, perm), `${s.id}: ${s.role} may not open ${s.route} (needs ${perm})`).toBe(true);
    }
  });

  it("gives every picture a caption that obeys the manual's content rules", () => {
    for (const s of SHOTS) {
      expect(s.caption.trim().length, s.id).toBeGreaterThan(10);
      expect(checkChapterText(s.caption), `${s.id} caption`).toEqual([]);
    }
  });

  it("says 'demo values' on any picture that shows rates, as the plan promises", () => {
    for (const s of SHOTS.filter((x) => x.showsRates)) expect(s.caption.toLowerCase(), s.id).toContain("demo values");
  });
});

describe("the picture files (guard 3)", () => {
  const files = fs.existsSync(IMG_DIR) ? fs.readdirSync(IMG_DIR).filter((f) => !f.startsWith(".")) : [];

  it("has a real PNG for every manifest entry", () => {
    for (const s of SHOTS) {
      const file = path.join(IMG_DIR, `${s.id}.png`);
      expect(fs.existsSync(file), `${s.id}.png is missing: run npm run manual:shots`).toBe(true);
      expect(fs.readFileSync(file).subarray(0, 8).equals(PNG_SIGNATURE), `${s.id}.png is not a PNG`).toBe(true);
    }
  });

  it("has a manifest entry for every file in the folder", () => {
    const ids = new Set(SHOTS.map((s) => `${s.id}.png`));
    for (const f of files) expect(ids.has(f), `${f} is in public/manual/img but not in the manifest`).toBe(true);
  });

  it("has every image that a chapter cites", () => {
    const cited = new Set<string>();
    if (fs.existsSync(CHAPTER_DIR)) {
      for (const f of fs.readdirSync(CHAPTER_DIR).filter((x) => x.endsWith(".md"))) {
        const text = fs.readFileSync(path.join(CHAPTER_DIR, f), "utf8");
        for (const m of text.matchAll(/\/manual\/img\/([A-Za-z0-9._-]+)/g)) cited.add(m[1]);
      }
    }
    for (const name of cited) expect(files.includes(name), `a chapter cites ${name}, which does not exist`).toBe(true);
  });

  it("records, for every picture, the commit and date it was captured on", () => {
    expect(fs.existsSync(LOG), "docs/manual/shots-log.json is missing: run npm run manual:shots").toBe(true);
    const log = JSON.parse(fs.readFileSync(LOG, "utf8")) as Record<string, { commit: string; date: string }>;
    for (const s of SHOTS) {
      expect(log[s.id], `${s.id} has no capture record`).toBeDefined();
      expect(log[s.id].commit, s.id).toMatch(/^[0-9a-f]{40}$/);
      expect(log[s.id].date, s.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});
