import { NextResponse } from "next/server";
import { refuseUnlessCronAuthorized } from "@/lib/cron-auth";
import { recordJob } from "@/server/services/job-runs";
import { runRetentionForAllOrgs } from "@/server/services/retention";
import { rewriteAllClosedSurveys } from "@/server/services/survey-rewrite";

export const dynamic = "force-dynamic";

/** Scheduled job: removes personal details that have outlived each organization's retention period, and rewrites the records of surveys that have closed (survey-rewrite.ts). */
async function handle(req: Request) {
  const refused = refuseUnlessCronAuthorized(req);
  if (refused) return refused;
  const { results, surveys } = await recordJob("data-retention", async () => {
    const results = await runRetentionForAllOrgs();
    const surveys = await rewriteAllClosedSurveys();
    // shown as a failed job so that it is looked at; the retention work above has already been done
    if (surveys.failed) throw new Error(`${surveys.failed} closed survey(s) could not be rewritten`);
    return { results, surveys };
  });
  return NextResponse.json({ ok: true, results, surveys });
}

export const GET = handle;
export const POST = handle;
