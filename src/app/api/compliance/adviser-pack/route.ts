import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { twoFactorStateFor } from "@/lib/auth/two-factor-gate";
import { ForbiddenError } from "@/lib/auth/permissions";
import { BusinessError } from "@/server/services/_base";
import { adviserPackFile } from "@/server/services/adviser-pack";
import { routeRefusal } from "@/server/services/entitlement-guard";

export const dynamic = "force-dynamic";

/**
 * The Legal Adviser Pack as a PDF or an Excel workbook (?format=pdf or ?format=xlsx). Only the founder and the company administrator may download it (legal governance, piece G6), and every download is audited by the service with who, the format and counts, never the content.
 * It holds company-level policy records only: no employee data.
 */
export async function GET(req: Request) {
  const ctx = await getSession();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ((await twoFactorStateFor(ctx)).state === "BLOCKED") return NextResponse.json({ error: "Two-factor authentication is required for your role. Turn it on under My security." }, { status: 403 });
  const off = routeRefusal(ctx, "/api/compliance/adviser-pack");
  if (off) return off;
  const format = new URL(req.url).searchParams.get("format") ?? "pdf";
  try {
    const f = await adviserPackFile(ctx, format as "pdf" | "xlsx");
    return new NextResponse(new Uint8Array(f.bytes), { headers: { "Content-Type": f.contentType, "Content-Disposition": `attachment; filename="${f.fileName}"`, "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof ForbiddenError) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (e instanceof BusinessError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
