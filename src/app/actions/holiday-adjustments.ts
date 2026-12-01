"use server";
import { actFor } from "./_run";
import * as adj from "@/server/services/holiday-adjustments";
import * as rec from "@/server/services/holiday-recovery";
const act = actFor("holiday-adjustments.ts");

const PATHS = ["/payroll/holidays"];

/** A payroll reviewer approves a holiday adjustment (never the person who approved the shift). It changes no pay yet. */
export async function approveHolidayAdjustmentAction(id: string) {
  return act(
    "payroll.inputs.approve",
    async (ctx) => {
      await adj.reviewHolidayAdjustment(ctx, id, "APPROVED");
      return { message: "Holiday adjustment approved. It changes no pay yet." };
    },
    PATHS,
  );
}

/** Someone other than the reviewer, and not the person, waives the balance still owed on an overpayment, with a reason. */
export async function waiveHolidayRecoveryAction(id: string, reason?: string) {
  return act(
    "payroll.inputs.approve",
    async (ctx) => {
      await rec.waiveHolidayRecovery(ctx, id, reason ?? "");
      return { message: "The balance is waived. What was already taken stays taken." };
    },
    PATHS,
  );
}

/** Records the date the person was told about the recovery (the text typed is the date, YYYY-MM-DD). */
export async function recordRecoveryNoticeAction(id: string, date?: string) {
  return act(
    "payroll.run",
    async (ctx) => {
      await rec.recordRecoveryNotice(ctx, id, date ?? "");
      return { message: "The date the person was told is recorded." };
    },
    PATHS,
  );
}

export async function rejectHolidayAdjustmentAction(id: string, reason?: string) {
  return act(
    "payroll.inputs.approve",
    async (ctx) => {
      await adj.reviewHolidayAdjustment(ctx, id, "REJECTED", reason);
      return { message: "Holiday adjustment rejected." };
    },
    PATHS,
  );
}
