/**
 * The timer that calls the scheduled jobs (docs/plans/job-timer.md). Off unless switched on; records retention, which removes personal
 * details for good, needs its own switch; and the job secret goes only to the site itself, over https, and into no result.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { jobsDueAt, runDueJobs, TIMER_EVERY_MINUTES } from "@/lib/job-timer";
import { JOBS } from "@/lib/launch-readiness";

const at = (iso: string) => new Date(`${iso}:00Z`);
const SECRET = "test-only-cron-secret-0123456789";
const ON = { JOB_TIMER: "on", CRON_SECRET: SECRET, URL: "https://app.example.test" };
type Call = (url: string | URL | Request, init?: RequestInit) => Promise<Response>;
const answering = () => vi.fn<Call>(async () => new Response("{}", { status: 200 }));
const called = (fetch: ReturnType<typeof answering>) => fetch.mock.calls.map((c) => String(c[0]).split("/api/cron/")[1]).sort();

describe("which jobs are due", () => {
  it("runs every job the launch checklist lists at some time in a month", () => {
    const seen = new Set<string>();
    for (let t = at("2027-02-01T00:00").getTime(); t < at("2027-03-01T00:00").getTime(); t += TIMER_EVERY_MINUTES * 60_000) for (const job of jobsDueAt(new Date(t))) seen.add(job);
    expect([...seen].sort()).toEqual(JOBS.map((j) => j.name).sort());
  });

  it("only names jobs that have an address in the app", () => {
    for (const j of JOBS) expect(fs.existsSync(path.resolve("src/app/api/cron", j.name, "route.ts")), j.name).toBe(true);
  });

  it("sends the morning jobs at 06:00 on a weekday, and no payroll reminders at the weekend", () => {
    const monday = jobsDueAt(at("2027-01-04T06:00"));
    expect(monday).toEqual(expect.arrayContaining(["payroll-reminders", "hr-digest", "sales-digest", "audit-seal"]));
    expect(monday).not.toContain("audit-heads");
    expect(jobsDueAt(at("2027-01-09T06:00"))).not.toContain("payroll-reminders");
  });

  it("keeps the weekly and monthly jobs to their day", () => {
    expect(jobsDueAt(at("2027-01-04T07:00"))).toContain("audit-heads");
    expect(jobsDueAt(at("2027-01-05T07:00"))).not.toContain("audit-heads");
    expect(jobsDueAt(at("2027-02-02T07:00"))).toContain("analytics-alerts");
    expect(jobsDueAt(at("2027-02-03T07:00"))).not.toContain("analytics-alerts");
  });

  it("still runs a job when the wake-up is a few minutes late, and does not run it twice", () => {
    expect(jobsDueAt(at("2027-01-04T06:04"))).toContain("payroll-reminders");
    expect(jobsDueAt(at("2027-01-04T06:05"))).not.toContain("payroll-reminders");
    expect(jobsDueAt(at("2027-01-04T06:05"))).toContain("audit-seal");
  });
});

describe("calling them", () => {
  const morning = at("2027-01-04T06:00");

  it("does nothing until it is switched on, and nothing without a secret or an https address", async () => {
    for (const env of [{ CRON_SECRET: SECRET, URL: ON.URL }, { ...ON, JOB_TIMER: "yes please" }, { ...ON, CRON_SECRET: "" }, { ...ON, URL: "" }, { ...ON, URL: "http://app.example.test" }]) {
      const fetch = answering();
      const out = await runDueJobs({ now: morning, env, fetch });
      expect(fetch).not.toHaveBeenCalled();
      expect(out.skipped).toBeTruthy();
      expect(JSON.stringify(out)).not.toContain(SECRET);
    }
  });

  it("calls each due job on its own site with the secret", async () => {
    const fetch = answering();
    const out = await runDueJobs({ now: morning, env: ON, fetch });
    expect(called(fetch)).toEqual([...jobsDueAt(morning)].sort());
    for (const [url, init] of fetch.mock.calls) {
      expect(String(url).startsWith("https://app.example.test/api/cron/")).toBe(true);
      expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${SECRET}`);
      expect(init?.redirect).toBe("error"); // the secret is not carried to wherever a redirect points
    }
    expect(out.results.every((r) => r.ok)).toBe(true);
    expect(JSON.stringify(out)).not.toContain(SECRET);
  });

  it("leaves records retention alone unless that is switched on as well", async () => {
    const night = at("2027-01-04T02:00");
    const off = answering();
    await runDueJobs({ now: night, env: ON, fetch: off });
    expect(called(off)).not.toContain("data-retention");
    const on = answering();
    await runDueJobs({ now: night, env: { ...ON, JOB_TIMER_RETENTION: "on" }, fetch: on });
    expect(called(on)).toContain("data-retention");
  });

  it("carries on when one job fails, and says which", async () => {
    const fetch = vi.fn<Call>(async (url) => {
      if (String(url).endsWith("/payroll-reminders")) throw new Error(`refused while sending ${SECRET}`);
      return new Response("{}", { status: String(url).endsWith("/hr-digest") ? 500 : 200 });
    });
    const out = await runDueJobs({ now: morning, env: ON, fetch });
    const by = Object.fromEntries(out.results.map((r) => [r.job, r]));
    expect(by["payroll-reminders"]).toMatchObject({ ok: false, status: null });
    expect(by["hr-digest"]).toMatchObject({ ok: false, status: 500 });
    expect(by["sales-digest"]).toMatchObject({ ok: true, status: 200 });
    expect(JSON.stringify(out)).not.toContain(SECRET);
  });
});

describe("the Netlify function", () => {
  it("wakes as often as the timetable assumes", () => {
    const source = fs.readFileSync(path.resolve("netlify/functions/job-timer.mts"), "utf8");
    expect(source).toContain(`schedule: "*/${TIMER_EVERY_MINUTES} * * * *"`);
    expect(source).toContain("runDueJobs");
  });
});
