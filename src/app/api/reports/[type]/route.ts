import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { twoFactorStateFor } from "@/lib/auth/two-factor-gate";
import { can } from "@/lib/auth/permissions";
import { buildReport, REPORT_TYPES, type ReportType } from "@/server/report-registry";
import { toCsv } from "@/server/services/reports";
import { reportWorkbook } from "@/lib/report-xlsx";
import { reportPermission } from "@/lib/report-access";
import { logAudit } from "@/server/services/audit";
import { routeRefusal } from "@/server/services/entitlement-guard";
import { scorecardPdf } from "@/lib/scorecard-pdf";
import { reportDownloadLimiter } from "@/lib/rate-limit";
import { limitedResponse } from "@/lib/rate-limit-http";
import { BusinessError } from "@/server/services/_base";

export async function GET(req: Request, { params }: { params: Promise<{ type: string }> }) {
  const { type } = await params;
  const ctx = await getSession();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ((await twoFactorStateFor(ctx)).state === "BLOCKED") return NextResponse.json({ error: "Two-factor authentication is required for your role. Turn it on under My security." }, { status: 403 });
  const off = routeRefusal(ctx, "/api/reports/[type]");
  if (off) return off;
  if (!can(ctx.role, reportPermission(type)))
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!REPORT_TYPES.includes(type as ReportType))
    return NextResponse.json({ error: "Unknown report" }, { status: 404 });
  // 10 downloads in 5 minutes per person (A8). Checked after the right and the two-factor state, so a refused call never uses up the allowance and the limit tells a person nothing they were not allowed to know.
  const slow = limitedResponse(reportDownloadLimiter, ctx.userId);
  if (slow) return slow;
  const sp = Object.fromEntries(new URL(req.url).searchParams.entries());
  let report;
  try {
    report = await buildReport(ctx, type as ReportType, sp);
  } catch (e) {
    // a month that is not a month, and the like: say so plainly
    if (e instanceof BusinessError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
  if (!report) return NextResponse.json({ error: "Unknown report" }, { status: 404 });
  const pdf = sp.format === "pdf";
  const xlsx = sp.format === "xlsx";
  // the PDF is the one-page HR scorecard only (HR analytics A7)
  if (pdf && type !== "analytics-scorecard") return NextResponse.json({ error: "A PDF is available for the HR scorecard only. Use Excel or CSV." }, { status: 400 });
  const body = report.rows.map(({ _total, ...r }) => (void _total, r));
  // every download is recorded with its format; an analytics download also with the month it is for
  await logAudit(ctx, {
    action: "REPORT_EXPORT",
    entity: "Report",
    entityId: type,
    newValue: { rows: report.rows.length, params: sp, format: pdf ? "pdf" : xlsx ? "xlsx" : "csv", ...(report.period ? { month: report.period } : {}) },
  });
  if (pdf) {
    const view = report.scorecardView!;
    const bytes = await scorecardPdf({ organization: view.organization, month: view.month, frozen: view.frozen ? { on: view.frozen.at.slice(0, 10), by: view.frozen.by } : null, rows: view.rows });
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="hr-scorecard-${view.month}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }
  if (xlsx) {
    const bytes = await reportWorkbook({ title: report.title, columns: report.columns, rows: body, totals: report.totals });
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${type}-${new Date().toISOString().slice(0, 10)}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  }
  const csv = toCsv(body, report.columns);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${type}-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
