import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { twoFactorStateFor } from "@/lib/auth/two-factor-gate";
import { ForbiddenError } from "@/lib/auth/permissions";
import { BusinessError } from "@/server/services/_base";
import { routeRefusal } from "@/server/services/entitlement-guard";
import { onboardingTemplateXlsx } from "@/server/services/onboarding-batch";

export const dynamic = "force-dynamic";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** The blank onboarding workbook, with the company's own job categories on the Grade drop-down. It holds no data of the company other than those names. */
export async function GET() {
  const ctx = await getSession();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ((await twoFactorStateFor(ctx)).state === "BLOCKED") return NextResponse.json({ error: "Two-factor authentication is required for your role. Turn it on under Settings, Security." }, { status: 403 });
  const off = routeRefusal(ctx, "/api/bulk-onboarding/template");
  if (off) return off;
  try {
    const bytes = await onboardingTemplateXlsx(ctx);
    return new NextResponse(new Uint8Array(bytes), { headers: { "Content-Type": XLSX, "Content-Disposition": 'attachment; filename="WorkforcePay-onboarding-template.xlsx"', "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof ForbiddenError) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (e instanceof BusinessError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
