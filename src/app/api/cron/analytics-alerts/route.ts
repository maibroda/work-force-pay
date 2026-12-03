import { NextResponse } from "next/server";
import { refuseUnlessCronAuthorized } from "@/lib/cron-auth";
import { recordJob } from "@/server/services/job-runs";
import { runAlertsForAllOrgs } from "@/server/services/analytics-alerts";

export const dynamic = "force-dynamic";

/** Scheduled job (monthly): checks last month's HR figures against their targets, raises the alerts and emails the HR administrators. See refuseUnlessCronAuthorized for the secret. */
async function handle(req: Request) {
  const refused = refuseUnlessCronAuthorized(req);
  if (refused) return refused;
  const results = await recordJob("analytics-alerts", () => runAlertsForAllOrgs());
  return NextResponse.json({ ok: true, results });
}

export const GET = handle;
export const POST = handle;
