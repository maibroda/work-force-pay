/**
 * The timer for the scheduled jobs (docs/plans/job-timer.md): which jobs are due at a wake-up, and calling them on the app's own address
 * with the job secret. No database and no library here, so the Netlify function that runs it stays small.
 *
 * Off unless JOB_TIMER is "on". Records retention removes personal details for good, so it also needs JOB_TIMER_RETENTION "on".
 */
import type { JobName } from "@/lib/launch-readiness";

export const TIMER_EVERY_MINUTES = 5;

/** A scheduled function is stopped after 30 seconds, so a job is waited for no longer than this. */
const WAIT_MS = 25_000;

/** Times are UTC. With no hour it is due every hour; with no days it is due every day. */
type When = { minute: number; hour?: number; weekdays?: readonly number[]; dayOfMonth?: number };

const MONDAY = 1;
const MONDAY_TO_FRIDAY = [1, 2, 3, 4, 5];

/** Every job in JOBS, or this does not compile. */
const TIMETABLE: Record<JobName, When | "every wake-up"> = {
  "audit-seal": "every wake-up",
  "payroll-reminders": { hour: 6, minute: 0, weekdays: MONDAY_TO_FRIDAY },
  "hr-digest": { hour: 6, minute: 0 },
  "analytics-alerts": { hour: 7, minute: 0, dayOfMonth: 2 },
  "journal-reversals": { hour: 1, minute: 0 },
  "recurring-journals": { hour: 1, minute: 30 },
  "data-retention": { hour: 2, minute: 0 },
  "audit-verify": { hour: 3, minute: 0 },
  "audit-heads": { hour: 7, minute: 0, weekdays: [MONDAY] },
  "sales-digest": { hour: 6, minute: 0 },
  "sales-automation": { minute: 15 },
  "sales-cases": { minute: 0 },
  "sales-health": { hour: 4, minute: 0 },
};

/** The jobs due at this wake-up. A wake-up a little late counts as the one it was meant to be. */
export function jobsDueAt(now: Date): JobName[] {
  const step = TIMER_EVERY_MINUTES * 60_000;
  const slot = new Date(Math.floor(now.getTime() / step) * step);
  return (Object.keys(TIMETABLE) as JobName[]).filter((job) => {
    const when = TIMETABLE[job];
    if (when === "every wake-up") return true;
    return (
      slot.getUTCMinutes() === when.minute &&
      (when.hour === undefined || slot.getUTCHours() === when.hour) &&
      (when.weekdays === undefined || when.weekdays.includes(slot.getUTCDay())) &&
      (when.dayOfMonth === undefined || slot.getUTCDate() === when.dayOfMonth)
    );
  });
}

export type JobCall = { job: JobName; ok: boolean; status: number | null; problem?: string };
export type TimerRun = { skipped?: string; results: JobCall[] };

/** The app's own address, only if it is https: the secret is never sent unprotected. */
function secureAddress(value: string | undefined): URL | null {
  try {
    const url = new URL(value ?? "");
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** Calls the jobs that are due. What comes back holds job names and statuses only: never the secret, never what a job answered. */
export async function runDueJobs(input: { now: Date; env: Record<string, string | undefined>; fetch?: typeof fetch }): Promise<TimerRun> {
  const { now, env } = input;
  const call = input.fetch ?? fetch;
  const skip = (why: string): TimerRun => ({ skipped: why, results: [] });
  if (env.JOB_TIMER !== "on") return skip('The job timer is switched off: JOB_TIMER is not "on".');
  const secret = env.CRON_SECRET;
  if (!secret) return skip("CRON_SECRET is not set, so no job can be called.");
  const site = secureAddress(env.URL);
  if (!site) return skip("The site's address (URL) is missing or is not https, so nothing was called.");

  const due = jobsDueAt(now).filter((job) => job !== "data-retention" || env.JOB_TIMER_RETENTION === "on");
  // together, so that one slow or failing job does not hold back the others
  const results = await Promise.all(
    due.map(async (job): Promise<JobCall> => {
      try {
        // a redirect is refused rather than followed, so the secret goes to this site alone
        const res = await call(new URL(`/api/cron/${job}`, site), { method: "POST", headers: { authorization: `Bearer ${secret}` }, redirect: "error", signal: AbortSignal.timeout(WAIT_MS) });
        return { job, ok: res.ok, status: res.status };
      } catch (e) {
        // the error's own words are not passed on: they are not ours to vouch for
        return { job, ok: false, status: null, problem: e instanceof Error && e.name === "TimeoutError" ? "no answer in time" : "could not be called" };
      }
    }),
  );
  return { results };
}
