import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { twoFactorStateFor } from "@/lib/auth/two-factor-gate";
import { can } from "@/lib/auth/permissions";
import { reportDays } from "@/lib/payroll/controls-report";
import { reportDownloadLimiter } from "@/lib/rate-limit";
import { limitedResponse } from "@/lib/rate-limit-http";
import { controlsReport, EXPORT_ROWS } from "@/server/services/payroll-controls-report";
import { buildExportContent, controlsPdf, controlsWorkbook } from "@/server/services/payroll-controls-export";
import { logAudit } from "@/server/services/audit";
import { routeRefusal } from "@/server/services/entitlement-guard";

export const dynamic = "force-dynamic";

/**
 * The owner's payroll controls report as a PDF or an Excel workbook. The right is checked HERE, on the server, with the same permission as the page
 * (`payroll.controls.report`: the Company Administrator and the Auditor, nobody else). The company comes only from the session, never from the address.
 * The report is the one the page shows (`controlsReport`), for the period asked for. Every download is recorded: who, when, the format, the period and a reference to the content.
 */
export async function GET(req: Request) {
  const ctx = await getSession();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ((await twoFactorStateFor(ctx)).state === "BLOCKED") return NextResponse.json({ error: "Two-factor authentication is required for your role. Turn it on under My security." }, { status: 403 });
  const off = routeRefusal(ctx, "/api/payroll/controls-report");
  if (off) return off;
  if (!can(ctx.role, "payroll.controls.report")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const sp = new URL(req.url).searchParams;
  const format = sp.get("format");
  if (format !== "pdf" && format !== "xlsx") return NextResponse.json({ error: "Choose a format: pdf or xlsx." }, { status: 400 });
  // the same allowance as every other report download; checked after the right and the two-factor state, so a refused call never uses it up
  const slow = limitedResponse(reportDownloadLimiter, ctx.userId);
  if (slow) return slow;

  const days = reportDays(sp.get("days") ?? undefined);
  const now = new Date();
  const report = await controlsReport(ctx, days, now, { rows: EXPORT_ROWS });
  const content = buildExportContent(report, { generatedBy: ctx.name, generatedByRole: ctx.role, generatedAt: now });
  await logAudit(ctx, {
    action: "PAYROLL_CONTROLS_REPORT_EXPORT",
    entity: "PayrollControlsReport",
    entityId: ctx.orgId,
    newValue: { format, days, periodFrom: content.period.from, periodTo: content.period.to, reference: content.reference },
  });

  const stamp = now.toISOString().slice(0, 10);
  if (format === "pdf") {
    const bytes = await controlsPdf(content);
    return new NextResponse(new Uint8Array(bytes), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="payroll-controls-report-${stamp}.pdf"`, "Cache-Control": "no-store" },
    });
  }
  const bytes = await controlsWorkbook(content);
  return new NextResponse(new Uint8Array(bytes), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="payroll-controls-report-${stamp}.xlsx"`, "Cache-Control": "no-store" },
  });
}
