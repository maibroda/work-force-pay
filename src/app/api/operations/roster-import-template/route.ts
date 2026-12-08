import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { twoFactorStateFor } from "@/lib/auth/two-factor-gate";
import { BusinessError } from "@/server/services/_base";
import { ForbiddenError } from "@/lib/auth/permissions";
import { XLSX_MIME } from "@/lib/sheet-import";
import { rosterImportTemplate } from "@/server/services/roster-template";
import { routeRefusal } from "@/server/services/entitlement-guard";

export const dynamic = "force-dynamic";

/** The Excel format of the roster import for one roster (?rosterId=): the headings, the shift codes and the people deployed at the site. Changes nothing. */
export async function GET(req: Request) {
  const ctx = await getSession();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ((await twoFactorStateFor(ctx)).state === "BLOCKED") return NextResponse.json({ error: "Two-factor authentication is required for your role. Turn it on under My security." }, { status: 403 });
  const off = routeRefusal(ctx, "/api/operations/roster-import-template");
  if (off) return off;
  const rosterId = new URL(req.url).searchParams.get("rosterId") ?? "";
  try {
    const f = await rosterImportTemplate(ctx, rosterId);
    return new NextResponse(new Uint8Array(f.buffer), { headers: { "Content-Type": XLSX_MIME, "Content-Disposition": `attachment; filename="${f.fileName}"`, "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof ForbiddenError) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (e instanceof BusinessError) return NextResponse.json({ error: e.message }, { status: 404 });
    throw e;
  }
}
