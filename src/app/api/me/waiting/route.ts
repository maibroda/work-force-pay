import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { twoFactorStateFor } from "@/lib/auth/two-factor-gate";
import { routeRefusal } from "@/server/services/entitlement-guard";
import { inboxFor, waitingTotal } from "@/server/services/waiting-on-me";

export const dynamic = "force-dynamic";

/**
 * The notification bell's feed (docs/plans/approval-inbox.md): what is waiting on the signed-in person. `?list=1` returns the items as well as the total. It only ever returns the caller's own
 * company's items that the caller may decide, writes nothing, and does not extend the session (a session ends at its fixed time whatever is read). A support session never reaches an API route.
 */
export async function GET(req: Request) {
  const ctx = await getSession();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ((await twoFactorStateFor(ctx)).state === "BLOCKED") return NextResponse.json({ error: "Two-factor authentication is required for your role. Turn it on under My security." }, { status: 403 });
  const off = routeRefusal(ctx, "/api/me/waiting");
  if (off) return off;
  const body = new URL(req.url).searchParams.get("list") === "1" ? await inboxFor(ctx) : { total: await waitingTotal(ctx) };
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
