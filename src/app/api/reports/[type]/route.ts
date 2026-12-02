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
  const sp = Object.fromEntries(new URL(req.url).searchParams.entries());
  const report = await buildReport(ctx, type as ReportType, sp);
  if (!report) return NextResponse.json({ error: "Unknown report" }, { status: 404 });
  const xlsx = sp.format === "xlsx";
  const body = report.rows.map(({ _total, ...r }) => (void _total, r));
  await logAudit(ctx, {
    action: "REPORT_EXPORT",
    entity: "Report",
    entityId: type,
    newValue: { rows: report.rows.length, params: sp, ...(xlsx ? { format: "xlsx" } : {}) },
  });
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
