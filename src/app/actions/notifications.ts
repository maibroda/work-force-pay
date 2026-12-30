"use server";

import { actFor } from "./_run";
import { markNotificationsRead } from "@/server/services/approval-history";

const act = actFor("notifications.ts");

/** A person marking their own notifications read. Signing in is the whole requirement: it touches nobody else's rows. */
export async function markNotificationsReadAction() {
  return act(undefined, (ctx) => markNotificationsRead(ctx), ["/notifications"]);
}
