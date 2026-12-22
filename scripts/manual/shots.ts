/**
 * Takes the pictures for the user manual (plan section 6).
 *
 *   npm run build                                   # once: the script photographs the BUILT app, so it looks like production
 *   set MANUAL_DATABASE_URL=postgresql://…/workforcepay_manual     # a LOCAL scratch database whose name ends in _manual
 *   npm run manual:shots                            # all pictures
 *   npm run manual:shots -- --only dashboard,problems
 *   npm run manual:shots -- --skip-seed             # reuse the scratch database as it is (skips the slow reseed)
 *   npm run manual:shots -- --stale                 # list pictures whose page changed since they were taken (no browser, no database)
 *
 * What it does, in order: refuses unless the target is a scratch database (scripts/manual/scratch-db.ts), creates that
 * database if it is missing, migrates and seeds it with the SYNTHETIC demo company (the seed empties it first, which is
 * why the refusal comes first and has no override), starts the built app on its own port against it, signs in as each
 * demo role by minting the same session cookie the route smoke test mints, and photographs each manifest entry in the
 * installed Chrome (CHROMIUM_PATH, or Chrome's usual place: nothing is downloaded). It stops only the app it started.
 *
 * It never reads DATABASE_URL, TEST_DATABASE_URL or .env, and it uses the fixed, non-secret test keys that already
 * guard the tests' synthetic data. The demo banner stays in every picture.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import crypto from "node:crypto";
import { Client } from "pg";
import { SignJWT } from "jose";
import { scratchDatabaseUrl, ScratchDatabaseError } from "./scratch-db";
import { PUBLIC_ROUTES, SHOTS, VIEWPORT, type ShotEntry } from "./manifest";

const ROOT = path.resolve(__dirname, "..", "..");
const IMG_DIR = path.join(ROOT, "public", "manual", "img");
const LOG_FILE = path.join(ROOT, "docs", "manual", "shots-log.json");
const NODE = process.execPath;
const PORT = Number(process.env.MANUAL_PORT ?? 3108);
const BASE = `http://localhost:${PORT}`;

type ShotLog = Record<string, { commit: string; date: string; route: string; role: string | null }>;

/** A stop with a plain message. It is thrown, not exited, so the `finally` that stops the app it started always runs. */
class Stop extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message);
  }
}

function fail(message: string, code = 1): never {
  throw new Stop(message, code);
}

function git(args: string[]): { ok: boolean; out: string } {
  const r = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim() };
}

function readLog(): ShotLog {
  return fs.existsSync(LOG_FILE) ? (JSON.parse(fs.readFileSync(LOG_FILE, "utf8")) as ShotLog) : {};
}

/** The source file of a route's page, for the "has this page changed since the picture" check. */
function pageFile(route: string): string {
  if (PUBLIC_ROUTES.includes(route)) return `src/app/(auth)${route}/page.tsx`;
  return `src/app/(app)${route === "/" ? "" : route}/page.tsx`;
}

async function listStale(): Promise<void> {
  const log = readLog();
  let stale = 0;
  for (const s of SHOTS) {
    const rec = log[s.id];
    if (!rec) {
      console.log(`NOT TAKEN   ${s.id}`);
      stale++;
      continue;
    }
    const diff = git(["diff", "--name-only", rec.commit, "HEAD", "--", pageFile(s.route)]);
    if (!diff.ok) {
      console.log(`UNKNOWN     ${s.id}  (taken on ${rec.date} at ${rec.commit.slice(0, 8)}, which this checkout does not have; re-take it)`);
      stale++;
    } else if (diff.out) {
      console.log(`PAGE CHANGED ${s.id}  (${pageFile(s.route)} changed since ${rec.date})`);
      stale++;
    }
  }
  console.log(stale === 0 ? "No picture is known to be out of date." : `${stale} picture(s) need a look.`);
}

function chromePath(): string {
  const fromEnv = process.env.CHROMIUM_PATH;
  if (fromEnv) {
    if (!fs.existsSync(fromEnv)) fail(`CHROMIUM_PATH points at ${fromEnv}, which does not exist.`);
    return fromEnv;
  }
  const local = process.env.LOCALAPPDATA ?? "";
  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
          path.join(local, "Google", "Chrome", "Application", "chrome.exe"),
        ]
      : process.platform === "darwin"
        ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
        : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  const found = candidates.find((c) => fs.existsSync(c));
  if (!found) fail("No Chrome found. Install Chrome or set CHROMIUM_PATH to a Chrome or Chromium program. Nothing is downloaded.");
  return found;
}

function portInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ port, host: "127.0.0.1" });
    s.once("connect", () => (s.destroy(), resolve(true)));
    s.once("error", () => resolve(false));
  });
}

function run(label: string, args: string[], env: NodeJS.ProcessEnv): void {
  console.log(`→ ${label}`);
  const r = spawnSync(NODE, args, { cwd: ROOT, env, stdio: "inherit" });
  if (r.status !== 0) fail(`${label} failed (exit ${r.status}).`);
}

/** Creates the scratch database if it is not there yet. The name has already been checked by the guard. */
async function ensureDatabase(url: string, database: string): Promise<void> {
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const c = new Client({ connectionString: admin.toString() });
  await c.connect();
  try {
    const have = await c.query("select 1 from pg_database where datname = $1", [database]);
    if (have.rowCount === 0) {
      console.log(`→ creating scratch database ${database}`);
      await c.query(`create database "${database}"`); // safe: the name matched ^[a-z][a-z0-9_]*_manual$
    }
  } finally {
    await c.end();
  }
}

function stopServer(child: ChildProcess | null): void {
  if (!child || child.pid === undefined) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill("SIGTERM");
}

async function waitForServer(timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const res = await fetch(`${BASE}/login`, { redirect: "manual" });
      if (res.status < 500) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`The app did not answer on ${BASE} within ${Math.round(timeoutMs / 1000)} s.`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--stale")) return listStale();

  // 1. The refusal. Nothing below runs unless this passes.
  let dbUrl: string;
  try {
    dbUrl = scratchDatabaseUrl(process.env);
  } catch (e) {
    if (e instanceof ScratchDatabaseError) fail(e.message, 2);
    throw e;
  }
  const database = decodeURIComponent(new URL(dbUrl).pathname.slice(1));

  const only = args.find((a) => a.startsWith("--only="))?.slice(7) ?? (args.includes("--only") ? args[args.indexOf("--only") + 1] : undefined);
  const wanted = only ? new Set(only.split(",").map((s) => s.trim())) : null;
  const shots: ShotEntry[] = wanted ? SHOTS.filter((s) => wanted.has(s.id)) : SHOTS;
  if (wanted && shots.length !== wanted.size) fail(`Unknown picture id in --only: ${[...wanted].filter((w) => !SHOTS.some((s) => s.id === w)).join(", ")}`);

  if (!fs.existsSync(path.join(ROOT, ".next", "BUILD_ID"))) fail("There is no production build. Run `npm run build` first; the pictures are taken from the built app.");
  const chrome = chromePath();
  if (await portInUse(PORT)) fail(`Something is already listening on port ${PORT}. Stop it, or set MANUAL_PORT to a free port. (The script will not photograph a server it did not start.)`);

  // The same non-secret keys the tests use for their synthetic data; a fresh random secret for the session cookies.
  const { TEST_FIELD_KEYS } = await import("../../tests/test-keys");
  const authSecret = crypto.randomBytes(32).toString("hex");
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_URL: dbUrl,
    TEST_DATABASE_URL: "",
    AUTH_SECRET: authSecret,
    ...TEST_FIELD_KEYS,
    HELP_CENTRE: "on",
    PORT: String(PORT),
    NEXT_TELEMETRY_DISABLED: "1",
  };

  // 2. The scratch database: created if missing, migrated, seeded (the seed empties it first).
  await ensureDatabase(dbUrl, database);
  run("migrate the scratch database", [path.join(ROOT, "node_modules", "prisma", "build", "index.js"), "migrate", "deploy"], env);
  if (!args.includes("--skip-seed")) run("seed the demo company into the scratch database", [path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs"), "prisma/seed.ts"], env);

  // 3. The built app, on its own port, against the scratch database.
  let server: ChildProcess | null = null;
  try {
    console.log(`→ starting the built app on port ${PORT}`);
    server = spawn(NODE, [path.join(ROOT, "node_modules", "next", "dist", "bin", "next"), "start", "-p", String(PORT)], { cwd: ROOT, env, stdio: "ignore" });
    await waitForServer(180_000);

    // 4. Session cookies, one per role needed, minted the way scripts/smoke.ts does it.
    const db = new Client({ connectionString: dbUrl });
    await db.connect();
    const cookies = new Map<string, string>();
    try {
      const org = await db.query<{ id: string }>('select id from "Organization" order by "createdAt" limit 1');
      if (org.rowCount === 0) fail("The scratch database has no organization; run without --skip-seed.");
      for (const role of new Set(shots.map((s) => s.role).filter((r): r is NonNullable<typeof r> => r !== null))) {
        const u = await db.query<{ id: string; name: string; email: string; employeeId: string | null; sessionVersion: number }>(
          'select id, name, email, "employeeId", "sessionVersion" from "User" where "organizationId" = $1 and role = $2 and active order by "createdAt" limit 1',
          [org.rows[0].id, role],
        );
        if (u.rowCount === 0) fail(`The demo company has no active ${role} user to sign in as.`);
        const user = u.rows[0];
        const token = await new SignJWT({ userId: user.id, orgId: org.rows[0].id, role, name: user.name, email: user.email, employeeId: user.employeeId, sessionVersion: user.sessionVersion })
          .setProtectedHeader({ alg: "HS256" })
          .setIssuedAt()
          .setExpirationTime("1h")
          .sign(new TextEncoder().encode(authSecret));
        cookies.set(role, token);
      }
    } finally {
      await db.end();
    }

    // 5. The pictures.
    const { chromium } = await import("@playwright/test");
    const browser = await chromium.launch({ executablePath: chrome, headless: true });
    fs.mkdirSync(IMG_DIR, { recursive: true });
    const log = readLog();
    const commit = git(["rev-parse", "HEAD"]).out;
    const today = new Date().toISOString().slice(0, 10);
    try {
      for (const s of shots) {
        const context = await browser.newContext({ viewport: VIEWPORT, locale: "en-GB", timezoneId: "Africa/Lagos", reducedMotion: "reduce", deviceScaleFactor: 1 });
        if (s.role) await context.addCookies([{ name: "wp_session", value: cookies.get(s.role)!, url: BASE }]);
        const page = await context.newPage();
        const res = await page.goto(`${BASE}${s.route}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
        if (!res || res.status() >= 400) fail(`${s.id}: ${s.route} answered ${res?.status() ?? "nothing"}.`);
        const landed = new URL(page.url()).pathname;
        if (landed === "/forbidden" || (landed === "/login" && s.route !== "/login")) fail(`${s.id}: ${s.route} sent ${s.role ?? "a signed-out visitor"} to ${landed}; the role cannot open it.`);
        if (landed !== s.route && !s.forwards) fail(`${s.id}: ${s.route} forwarded to ${landed}; if that is intended, mark the entry forwards: true.`);
        if (s.waitText) await page.getByText(s.waitText, { exact: false }).first().waitFor({ timeout: 60_000 });
        else await page.locator("main h1, main h2, h1").first().waitFor({ timeout: 60_000 });
        await page.waitForLoadState("load", { timeout: 60_000 });
        await page.waitForTimeout(800); // let late client pieces settle
        const body = await page.locator("body").innerText();
        if (/Application error|Internal Server Error|Unhandled Runtime Error/.test(body)) fail(`${s.id}: the page shows an error.`);
        await page.screenshot({ path: path.join(IMG_DIR, `${s.id}.png`), ...(s.crop ? { clip: s.crop } : {}) });
        await context.close();
        log[s.id] = { commit, date: today, route: s.route, role: s.role };
        console.log(`✔ ${s.id}`);
      }
    } finally {
      await browser.close();
    }
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    const ordered = Object.fromEntries(Object.entries(log).sort(([a], [b]) => a.localeCompare(b)));
    fs.writeFileSync(LOG_FILE, JSON.stringify(ordered, null, 2) + "\n");
    console.log(`Done: ${shots.length} picture(s) in public/manual/img, capture record in docs/manual/shots-log.json.`);
  } finally {
    stopServer(server);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(e instanceof Stop ? e.code : 1);
});
