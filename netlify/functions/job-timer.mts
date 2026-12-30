/**
 * Netlify's timer for the scheduled jobs (src/lib/job-timer.ts, docs/going-live.md). It runs only on the published site, and does nothing
 * until JOB_TIMER is "on". The schedule is in UTC.
 */
import { runDueJobs } from "../../src/lib/job-timer";

export default async function jobTimer() {
  // job names and statuses only
  console.log(JSON.stringify(await runDueJobs({ now: new Date(), env: process.env })));
  return new Response(null, { status: 204 });
}

export const config = { schedule: "*/5 * * * *" };
