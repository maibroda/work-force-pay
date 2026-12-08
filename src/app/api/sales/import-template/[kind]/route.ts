import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { twoFactorStateFor } from "@/lib/auth/two-factor-gate";
import { can } from "@/lib/auth/permissions";
import { COLUMNS, IMPORT_KINDS, importTemplateCsv, type ImportKind } from "@/lib/sales/import";
import { csvTemplateToXlsx, standardTemplateNotes, XLSX_MIME } from "@/lib/sheet-import";
import { routeRefusal } from "@/server/services/entitlement-guard";

export const dynamic = "force-dynamic";

/** The blank CSV for importing leads, accounts or contacts: the column headers and one example row. With ?format=xlsx, the same as an Excel file. */
export async function GET(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const k = kind.toUpperCase() as ImportKind;
  if (!IMPORT_KINDS.includes(k)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const ctx = await getSession();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ((await twoFactorStateFor(ctx)).state === "BLOCKED") return NextResponse.json({ error: "Two-factor authentication is required for your role. Turn it on under My security." }, { status: 403 });
  const off = routeRefusal(ctx, "/api/sales/import-template/[kind]");
  if (off) return off;
  if (!can(ctx.role, "sales.manage")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (new URL(req.url).searchParams.get("format") === "xlsx") {
    const notes = standardTemplateNotes(`Sales import: ${kind.toLowerCase()}`, COLUMNS[k]);
    const buf = await csvTemplateToXlsx(importTemplateCsv(k), { sheetName: kind.charAt(0).toUpperCase() + kind.slice(1).toLowerCase(), notes });
    return new NextResponse(new Uint8Array(buf), { headers: { "Content-Type": XLSX_MIME, "Content-Disposition": `attachment; filename="sales-${kind}-import-template.xlsx"`, "Cache-Control": "no-store" } });
  }
  return new NextResponse(`﻿${importTemplateCsv(k)}`, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="sales-${kind}-import-template.csv"`, "Cache-Control": "no-store" },
  });
}
