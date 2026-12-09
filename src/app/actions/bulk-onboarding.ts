"use server";
import { actFor } from "./_run";
import * as svc from "@/server/services/onboarding-batch";
const act = actFor("bulk-onboarding.ts");

const PAGE = "/employees/bulk-onboarding";

/** Checks a stored upload again (for example after the company's records changed). The service checks the right, the switch and that the upload is the company's own. Posts nothing. */
export async function recheckOnboardingAction(id: string) {
  return act("onboarding.manage", async (ctx) => {
    const b = await svc.checkOnboardingBatch(ctx, id);
    return { message: b.status === "READY" ? "Checked: no errors." : b.status === "HAS_ERRORS" ? `Checked: ${b.errorCount} error(s) to fix.` : "Checked: the file could not be used." };
  }, [PAGE, `${PAGE}/${id}`]);
}

/** Sets an upload aside: the stored file is deleted, the record and its list of problems stay. */
export async function discardOnboardingAction(id: string) {
  return act("onboarding.manage", async (ctx) => {
    await svc.discardOnboardingBatch(ctx, id);
    return { message: "Discarded. The stored file was deleted." };
  }, [PAGE, `${PAGE}/${id}`]);
}

export async function setOnboardingEnabledAction(enabled: boolean) {
  return act("settings.manage", async (ctx) => {
    await svc.setOnboardingEnabled(ctx, Boolean(enabled));
    return { message: enabled ? "Bulk onboarding is switched on." : "Bulk onboarding is switched off. Uploads already made stay as they are." };
  }, [PAGE]);
}
