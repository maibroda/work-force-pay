import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { twoFactorStateFor } from "@/lib/auth/two-factor-gate";
import { routeRefusal } from "@/server/services/entitlement-guard";
import { notificationCounts, notificationList } from "@/server/services/approval-history";

export const dynamic = "force-dynamic";

/**
 * The notification bell's feed (docs/plans/approval-inbox.md): what is waiting on the signed-in person. `?list=1` returns the items as well as the total. It only ever returns the caller's own
 * company's items that the caller may decide. It decides nothing; the one thing it writes is the caller's own notification history (approval-history.ts). It does not extend the session (a
 * session ends at its fixed time whatever is read). A support session never reaches an API route.
 */
export async function GET(req: Request) {
  const ctx = await getSession();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ((await twoFactorStateFor(ctx)).state === "BLOCKED") return NextResponse.json({ error: "Two-factor authentication is required for your role. Turn it on under My security." }, { status: 403 });
  const off = routeRefusal(ctx, "/api/me/waiting");
  if (off) return off;
  const list = new URL(req.url).searchParams.get("list") === "1" ? await notificationList(ctx) : null;
  const body = list ? { total: list.total, unread: list.unread, entries: list.entries } : await notificationCounts(ctx);
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
