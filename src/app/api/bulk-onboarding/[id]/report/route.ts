import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { twoFactorStateFor } from "@/lib/auth/two-factor-gate";
import { ForbiddenError } from "@/lib/auth/permissions";
import { BusinessError } from "@/server/services/_base";
import { routeRefusal } from "@/server/services/entitlement-guard";
import { onboardingErrorReportCsv, onboardingRowsToFixXlsx } from "@/server/services/onboarding-batch";

export const dynamic = "force-dynamic";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * The result of a check as a file. format=csv: every problem (sheet, row, column, what is wrong), with no personal value in it. format=xlsx: the rows that have a problem, with the
 * wrong cells coloured; a NIN or an account number is shown by its last four digits only. Downloading the second one is audited. Scoped to the caller's company by the service.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getSession();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ((await twoFactorStateFor(ctx)).state === "BLOCKED") return NextResponse.json({ error: "Two-factor authentication is required for your role. Turn it on under Settings, Security." }, { status: 403 });
  const off = routeRefusal(ctx, "/api/bulk-onboarding/[id]/report");
  if (off) return off;
  const { id } = await params;
  const format = new URL(req.url).searchParams.get("format") === "xlsx" ? "xlsx" : "csv";
  try {
    if (format === "xlsx") {
      const bytes = await onboardingRowsToFixXlsx(ctx, id);
      return new NextResponse(new Uint8Array(bytes), { headers: { "Content-Type": XLSX, "Content-Disposition": 'attachment; filename="onboarding-rows-to-fix.xlsx"', "Cache-Control": "no-store" } });
    }
    const csv = await onboardingErrorReportCsv(ctx, id);
    return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="onboarding-problems.csv"', "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof ForbiddenError) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (e instanceof BusinessError) return NextResponse.json({ error: e.message }, { status: 404 });
    throw e;
  }
}
