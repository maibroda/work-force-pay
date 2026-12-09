import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { twoFactorStateFor } from "@/lib/auth/two-factor-gate";
import { ForbiddenError } from "@/lib/auth/permissions";
import { BULK_MAX_BYTES } from "@/lib/bulk-onboarding/reader";
import { BusinessError } from "@/server/services/_base";
import { routeRefusal } from "@/server/services/entitlement-guard";
import { uploadOnboardingFile } from "@/server/services/onboarding-batch";

export const dynamic = "force-dynamic";

/**
 * Uploads the filled-in bulk onboarding workbook: it is stored encrypted and checked, and the answer is the batch with its result. Nothing is posted. Everything is checked again by the
 * service (who may do it, that the company has switched bulk onboarding on, the file's type and size, and every row).
 */
export async function POST(req: Request) {
  const ctx = await getSession();
  if (!ctx) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ((await twoFactorStateFor(ctx)).state === "BLOCKED") return NextResponse.json({ error: "Two-factor authentication is required for your role. Turn it on under Settings, Security." }, { status: 403 });
  const off = routeRefusal(ctx, "/api/bulk-onboarding/upload");
  if (off) return off;

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "The upload could not be read. A single request is limited to about 12 MB." }, { status: 400 });
  }
  const file = form.get("file");
  if (!file || typeof file === "string") return NextResponse.json({ error: "Choose the workbook to upload." }, { status: 400 });
  if (file.size > BULK_MAX_BYTES) return NextResponse.json({ error: `The file is larger than ${BULK_MAX_BYTES / 1024 / 1024} MB. Remove rows that are not needed, or onboard in two files.` }, { status: 400 }); // refused before it is read
  try {
    const batch = await uploadOnboardingFile(ctx, { fileName: file.name, bytes: Buffer.from(await file.arrayBuffer()) });
    return NextResponse.json({ batch });
  } catch (e) {
    if (e instanceof ForbiddenError) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (e instanceof BusinessError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
