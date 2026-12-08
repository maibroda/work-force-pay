import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { twoFactorStateFor } from "@/lib/auth/two-factor-gate";
import { can } from "@/lib/auth/permissions";
import { INPUT_COLUMNS, inputTemplateCsv } from "@/lib/client-inputs";
import { csvTemplateToXlsx, standardTemplateNotes, XLSX_MIME } from "@/lib/sheet-import";
import { routeRefusal } from "@/server/services/entitlement-guard";

export const dynamic = "force-dynamic";

/** The blank CSV a client fills in for the month's inputs: the column headers and three example rows. With ?format=xlsx, the same as an Excel file. */
export async function GET(req: Request) {
  const ctx = await getSession();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ((await twoFactorStateFor(ctx)).state === "BLOCKED") return NextResponse.json({ error: "Two-factor authentication is required. Set it up under My security." }, { status: 403 });
  const off = routeRefusal(ctx, "/api/portal/inputs/template");
  if (off) return off;
  if (!can(ctx.role, "portal.inputs")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (new URL(req.url).searchParams.get("format") === "xlsx") {
    const notes = standardTemplateNotes("Monthly inputs", INPUT_COLUMNS, ["Amounts are in naira for the whole month, for example 45000 or 45,000.50."]);
    const buf = await csvTemplateToXlsx(inputTemplateCsv(), { sheetName: "Inputs", notes });
    return new NextResponse(new Uint8Array(buf), { headers: { "Content-Type": XLSX_MIME, "Content-Disposition": 'attachment; filename="monthly-inputs-template.xlsx"', "Cache-Control": "no-store" } });
  }
  return new NextResponse(`﻿${inputTemplateCsv()}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="monthly-inputs-template.csv"',
    },
  });
}
