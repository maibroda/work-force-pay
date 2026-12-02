/**
 * The line of words under the status of a holiday adjustment on the Public holidays page. Pure (no database, no framework) so the wording can be tested. A positive difference is PAID by the earliest open payroll after the one that paid the day;
 * an overpayment (a negative difference) is RECOVERED, and only when the company's recovery switch is on: it is never described as "paid". The statuses that have their own words on the page (rejected, recovering, recovered, waived) get no line here.
 */
export interface AdjustmentNoteInput {
  status: string;
  /** The net difference in naira (negative: an overpayment); null while it cannot be worked out. */
  netDifference: number | null;
  /** The earliest open payroll period after the one that paid the day, when there is one. */
  nextOpenPeriodName: string | null;
  /** The company's recovery switch. */
  recoveryOn: boolean;
  /** The payroll period of the run that paid an applied adjustment. */
  appliedPeriodName: string | null;
}

export interface AdjustmentNote {
  text: string;
  /** "warn" is for something to do (no open payroll to take it). */
  tone: "info" | "warn";
}

export function adjustmentNote(i: AdjustmentNoteInput): AdjustmentNote | null {
  if (i.netDifference === null) return null;
  const waiting = i.status === "PROPOSED";
  if (i.status === "APPLIED") return { text: i.appliedPeriodName ? `Paid by the ${i.appliedPeriodName} payroll` : "Paid in a payroll", tone: "info" };
  if (i.status !== "PROPOSED" && i.status !== "APPROVED") return null;
  if (i.netDifference < 0) {
    if (!i.recoveryOn) return { text: "Recovery is switched off: nothing is taken from pay", tone: "info" };
    if (!i.nextOpenPeriodName) return { text: "No open payroll after the original period: open the next period so the balance can be recovered", tone: "warn" };
    return { text: `${waiting ? "Recovery would start with" : "Recovery starts with"} the ${i.nextOpenPeriodName} payroll`, tone: "info" };
  }
  if (!i.nextOpenPeriodName) return { text: "No open payroll after the original period: open the next period so it can be paid", tone: "warn" };
  return { text: `${waiting ? "Would be paid by" : "Paid by"} the ${i.nextOpenPeriodName} payroll`, tone: "info" };
}
