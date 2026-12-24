/**
 * Downloading the manual from the Help Centre (plan docs/plans/user-manual.md, section 5 and the founder's answer 5). This is access control: who is offered, and who is served, a
 * PDF or Word file. The rule: a file is yours only if you may open every chapter inside it in the Help Centre, and a client's own people get the client booklet only. It is decided
 * from the record the build made of what went into each file, and from the chapters as they are now, on the server, on every request.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ctx } from "@/lib/auth/context";
import type { Role } from "@/lib/auth/permissions";
import { canReadChapter } from "@/lib/help/access";
import { parseChapter, type Chapter, type ChapterAudience } from "@/lib/help/chapter";
import { loadChapters } from "@/lib/help/chapters";
import { listDownloads, mayDownload, readDownload, type ManualManifest } from "@/lib/help/downloads";
import { GET } from "@/app/api/help/manual/[file]/route";

vi.mock("server-only", () => ({}));
const sess = vi.hoisted(() => ({ ctx: null as Ctx | null, twoFactor: "OK" as string }));
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/session")>()), getSession: async () => sess.ctx }));
vi.mock("@/lib/auth/two-factor-gate", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/two-factor-gate")>()), twoFactorStateFor: async () => ({ state: sess.twoFactor }) }));

const ROLES: Role[] = ["SUPER_ADMIN", "COMPANY_ADMIN", "HR_ADMIN", "HR_OFFICER", "OPERATIONS", "PAYROLL_ADMIN", "FINANCE", "AUDITOR", "SUPERVISOR", "EMPLOYEE", "CLIENT_APPROVER", "CLIENT_HR", "BUSINESS_DEV", "SALES_REP", "SALES_MANAGER", "ACCOUNT_MANAGER"];
const CLIENTS: Role[] = ["CLIENT_APPROVER", "CLIENT_HR"];
const STAFF = ROLES.filter((r) => !CLIENTS.includes(r));

const part = (slug: string, ...audiences: ChapterAudience[]) => ({ slug, audiences });
const book = (chapters: ReturnType<typeof part>[], formats: ("pdf" | "docx")[] = ["pdf", "docx"]) => ({ subtitle: "s", builtOn: "2026-12-22", version: "abc1234", formats, chapters });
const MANIFEST: ManualManifest = {
  books: {
    "manual-full": book([part("start", "all"), part("run", "payroll_officer"), part("portal", "client")]),
    "manual-client": book([part("start", "all"), part("portal", "client")]),
    "manual-payroll-officer": book([part("start", "all"), part("run", "payroll_officer")]),
    "manual-auditor": book([part("start", "all")], ["docx"]),
  },
};
const chapter = (slug: string, audiences: string): Chapter => parseChapter(`---\ntitle: t\nsummary: s\naudiences: ${audiences}\norder: 1\n---\nWords.\n`, `10-${slug}.md`);
const NOW = [chapter("start", "[all]"), chapter("run", "[payroll_officer]"), chapter("portal", "[client]")];
const may = (role: Role, file: string, now = NOW) => mayDownload(role, file, MANIFEST.books[file], now);

describe("who may download which file", () => {
  it("gives a client's own people the client booklet and nothing else, even a file they could read all of", () => {
    for (const role of CLIENTS) {
      expect(may(role, "manual-client")).toBe(true);
      for (const f of ["manual-full", "manual-payroll-officer", "manual-auditor"]) expect(may(role, f), `${role} ${f}`).toBe(false);
    }
  });

  it("never gives anyone a file holding a chapter they may not open in the Help Centre", () => {
    for (const role of ROLES)
      for (const [file, b] of Object.entries(MANIFEST.books)) if (may(role, file)) for (const c of b.chapters) expect(canReadChapter(role, c), `${role} ${file} ${c.slug}`).toBe(true);
  });

  it("gives every staff role the staff booklets, and not a file with a chapter written for the client alone", () => {
    for (const role of STAFF) {
      expect(may(role, "manual-payroll-officer"), role).toBe(true);
      expect(may(role, "manual-full"), role).toBe(false);
      expect(may(role, "manual-client"), role).toBe(false);
    }
  });

  it("follows a chapter that has been closed since the file was built", () => {
    const closed = [chapter("start", "[all]"), chapter("run", "[payroll_officer]"), chapter("portal", "[payroll_officer]")];
    expect(may("CLIENT_APPROVER", "manual-client", closed)).toBe(false);
  });

  it("decides from what is IN the file: a chapter opened to more people since does not open the old file", () => {
    const opened = [chapter("start", "[all]"), chapter("run", "[all]"), chapter("portal", "[all]")];
    expect(may("CLIENT_APPROVER", "manual-full", opened)).toBe(false);
    expect(may("PAYROLL_ADMIN", "manual-full", opened)).toBe(false);
  });

  it("refuses a file with no chapters recorded", () => {
    expect(mayDownload("COMPANY_ADMIN", "manual-full", book([]), NOW)).toBe(false);
  });
});

describe("reading the built files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-dl-"));
  for (const [file, b] of Object.entries(MANIFEST.books)) for (const f of ["pdf", "docx"]) fs.writeFileSync(path.join(dir, `${file}.${f}`), `${file}.${f} ${b.version}`);
  fs.writeFileSync(path.join(dir, "secret.txt"), "not the manual");
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(MANIFEST));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("lists only what the role may have, in the formats that were built", () => {
    expect(listDownloads("CLIENT_HR", NOW, dir).map((d) => d.file)).toEqual(["manual-client"]);
    expect(listDownloads("AUDITOR", NOW, dir).map((d) => [d.file, d.formats])).toEqual([
      ["manual-payroll-officer", ["pdf", "docx"]],
      ["manual-auditor", ["docx"]],
    ]);
  });

  it("serves a permitted file", () => {
    const got = readDownload("PAYROLL_ADMIN", "manual-payroll-officer.pdf", NOW, dir);
    expect(got).toMatchObject({ ok: true, fileName: "manual-payroll-officer.pdf", mime: "application/pdf" });
    expect(got.ok && got.bytes.toString()).toBe("manual-payroll-officer.pdf abc1234");
  });

  it("refuses a file the role may not have", () => {
    expect(readDownload("CLIENT_APPROVER", "manual-full.docx", NOW, dir)).toEqual({ ok: false, status: 403 });
  });

  it("finds nothing under a name that is not a built file: no other file, no way out of the folder, no format that was not built", () => {
    for (const name of ["secret.txt", "manifest.json", "../manifest.json", "..%2Fmanifest.json", "manual-full", "manual-full.pdf/..", "manual-nobody.pdf", "manual-auditor.pdf", "__proto__.pdf", "manual-full.exe"])
      expect(readDownload("COMPANY_ADMIN", name, NOW, dir), name).toEqual({ ok: false, status: 404 });
  });

  it("offers nothing when there is no record of the build, or the record is broken", () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-dl-none-"));
    try {
      fs.writeFileSync(path.join(empty, "manual-full.pdf"), "x");
      expect(listDownloads("COMPANY_ADMIN", NOW, empty)).toEqual([]);
      expect(readDownload("COMPANY_ADMIN", "manual-full.pdf", NOW, empty)).toEqual({ ok: false, status: 404 });
      fs.writeFileSync(path.join(empty, "manifest.json"), "{ not json");
      expect(listDownloads("COMPANY_ADMIN", NOW, empty)).toEqual([]);
      fs.writeFileSync(path.join(empty, "manifest.json"), JSON.stringify({ books: { "manual-full": { formats: ["pdf"] } } }));
      expect(listDownloads("COMPANY_ADMIN", NOW, empty)).toEqual([]);
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });
});

describe("the download address", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-dl-app-"));
  const dir = path.join(root, "dist", "manual");
  fs.mkdirSync(dir, { recursive: true });
  const real = loadChapters();
  // each file holds what the build puts in it: everything in the full manual, and in the client booklet only the chapters written for everyone or for clients
  const parts = (chapters: Chapter[]) => chapters.map((c) => ({ slug: c.slug, audiences: c.audiences }));
  const forClients = real.filter((c) => c.audiences.includes("all") || c.audiences.includes("client"));
  for (const f of ["manual-full", "manual-client"]) fs.writeFileSync(path.join(dir, `${f}.pdf`), "%PDF-test");
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ books: { "manual-full": book(parts(real), ["pdf"]), "manual-client": book(parts(forClients), ["pdf"]) } }));

  const before = process.env.HELP_CENTRE;
  beforeEach(() => {
    sess.ctx = { userId: "u", orgId: "o", role: "PAYROLL_ADMIN" } as Ctx;
    sess.twoFactor = "OK";
    process.env.HELP_CENTRE = "on";
    // the app looks for the built files under the folder it runs in; the chapters were read from the project before this
    vi.spyOn(process, "cwd").mockReturnValue(root);
  });
  afterAll(() => {
    vi.restoreAllMocks();
    process.env.HELP_CENTRE = before;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const call = (file: string) => GET(new Request(`http://localhost/api/help/manual/${file}`), { params: Promise.resolve({ file }) });

  it("sends the file as a download that is not kept by browsers or proxies", async () => {
    const res = await call("manual-full.pdf");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="manual-full.pdf"');
    expect(res.headers.get("cache-control")).toBe("no-store, private");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.text()).toBe("%PDF-test");
  });

  it("refuses someone signed out, or without the two-factor sign-in their role requires", async () => {
    sess.ctx = null;
    expect((await call("manual-full.pdf")).status).toBe(401);
    sess.ctx = { userId: "u", orgId: "o", role: "PAYROLL_ADMIN" } as Ctx;
    sess.twoFactor = "BLOCKED";
    expect((await call("manual-full.pdf")).status).toBe(403);
  });

  it("is not there while the Help Centre is switched off", async () => {
    delete process.env.HELP_CENTRE;
    expect((await call("manual-full.pdf")).status).toBe(404);
  });

  it("refuses a client's own person the full manual, and gives them the client booklet", async () => {
    sess.ctx = { userId: "u", orgId: "o", role: "CLIENT_APPROVER" } as Ctx;
    expect((await call("manual-full.pdf")).status).toBe(403);
    expect((await call("manual-client.pdf")).status).toBe(200);
  });
});
