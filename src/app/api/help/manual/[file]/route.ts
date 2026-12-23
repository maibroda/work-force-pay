import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { twoFactorStateFor } from "@/lib/auth/two-factor-gate";
import { loadChapters } from "@/lib/help/chapters";
import { readDownload } from "@/lib/help/downloads";
import { helpCentreEnabled } from "@/lib/help/switch";
import { routeRefusal } from "@/server/services/entitlement-guard";

export const dynamic = "force-dynamic";

/**
 * One built file of the user manual. Who may have it is decided here, on every request (src/lib/help/downloads.ts): signed in, with two-factor where the role requires it, the Help
 * Centre switched on, and only a file whose every chapter this person may open. Not audited: it holds the manual's text and pictures of the invented demo company, no company data.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const ctx = await getSession();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ((await twoFactorStateFor(ctx)).state === "BLOCKED") return NextResponse.json({ error: "Two-factor authentication is required for your role. Turn it on under My security." }, { status: 403 });
  const off = routeRefusal(ctx, "/api/help/manual/[file]");
  if (off) return off;
  const notFound = NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!helpCentreEnabled()) return notFound;
  const got = readDownload(ctx.role, (await params).file, loadChapters());
  if (!got.ok) return got.status === 403 ? NextResponse.json({ error: "Forbidden" }, { status: 403 }) : notFound;
  return new NextResponse(new Uint8Array(got.bytes), {
    headers: {
      "Content-Type": got.mime,
      "Content-Length": String(got.bytes.length),
      "Content-Disposition": `attachment; filename="${got.fileName}"`,
      "Cache-Control": "no-store, private",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
