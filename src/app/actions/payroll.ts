"use server";
import { actFor } from "./_run";
import * as st from "@/server/services/structures";
import * as inp from "@/server/services/inputs";
import * as pr from "@/server/services/payroll";
import * as pack from "@/server/services/statutory-pack";
import * as issue from "@/server/services/payroll-issue";
import * as controls from "@/server/services/payroll-controls";
import * as pay from "@/server/services/payments";
import * as integrity from "@/server/services/payment-integrity";
import * as outsideBank from "@/server/services/paid-outside-bank";
import * as tieOut from "@/server/services/payroll-tie-out";
import * as soleOp from "@/server/services/sole-operator";
import * as waivers from "@/server/services/reconciliation-waiver";
import * as findings from "@/server/services/reconciliation-findings";
import * as stat from "@/server/services/statutory";
import * as payeSetup from "@/server/services/paye-setup";
const act = actFor("payroll.ts");

type V = Record<string, unknown>;

export async function createStructureAction(v: st.StructureInput) {
  return act(
    "structure.manage",
    async (ctx) => {
      const s = await st.createStructure(ctx, v);
      return {
        message: `Salary structure ${s.name} created (${s.status}).`,
        redirectTo: `/payroll/structures/${s.id}`,
      };
    },
    ["/payroll/structures"],
  );
}
export async function createClientStructureAction(v: Record<string, unknown>) {
  return act(
    "structure.manage",
    async (ctx) => {
      const s = await st.createClientStructure(ctx, { clientId: String(v.clientId ?? ""), code: String(v.code ?? ""), name: typeof v.name === "string" ? v.name : undefined, copyFromId: typeof v.copyFromId === "string" && v.copyFromId ? v.copyFromId : undefined });
      return { message: `Salary structure ${s.name} created for the client (draft: add role structures, then activate).`, redirectTo: `/payroll/structures/${s.id}` };
    },
    ["/payroll/structures"],
  );
}
export async function assignStructureToClientAction(v: Record<string, unknown>) {
  return act(
    "structure.manage",
    async (ctx) => {
      const s = await st.assignStructureToClient(ctx, String(v.structureId ?? ""), String(v.clientId ?? ""));
      return { message: `${s.name} now belongs to the client: it can be used only on that client's contracts.` };
    },
    ["/payroll/structures"],
  );
}
export async function createRoleStructureAction(v: Record<string, unknown>) {
  return act(
    "structure.manage",
    async (ctx) => {
      const s = await st.createRoleStructure(ctx, { parentId: String(v.parentId ?? ""), categoryId: String(v.categoryId ?? ""), code: String(v.code ?? ""), name: typeof v.name === "string" ? v.name : undefined });
      return { message: `Role structure ${s.name} created as a draft copy of its parent: edit it, then activate it.`, redirectTo: `/payroll/structures/${s.id}` };
    },
    ["/payroll/structures"],
  );
}
export async function updateStructureAction(id: string, v: st.StructureInput) {
  return act(
    "structure.manage",
    async (ctx) => {
      await st.updateStructure(ctx, id, v);
      return { message: "Draft structure updated.", redirectTo: `/payroll/structures/${id}` };
    },
    ["/payroll/structures"],
  );
}
export async function activateStructureAction(id: string) {
  return act(
    "structure.manage",
    async (ctx) => {
      await st.activateStructure(ctx, id);
      return { message: "Structure activated." };
    },
    ["/payroll/structures"],
  );
}
export async function deactivateStructureAction(id: string) {
  return act(
    "structure.manage",
    async (ctx) => {
      await st.deactivateStructure(ctx, id);
      return { message: "Structure deactivated." };
    },
    ["/payroll/structures"],
  );
}
export async function cloneStructureAction(id: string, code?: string) {
  return act(
    "structure.manage",
    async (ctx) => {
      const c = code?.trim().toUpperCase() || `COPY-${Date.now().toString(36).toUpperCase()}`;
      const s = await st.cloneStructure(ctx, id, c, `Copy (${c})`);
      return { message: "Cloned as a new DRAFT version.", redirectTo: `/payroll/structures/${s.id}` };
    },
    ["/payroll/structures"],
  );
}

export async function createOvertimeAction(v: V) {
  return act(
    "payroll.inputs",
    async (ctx) => {
      const o = await inp.createOvertime(ctx, v as never);
      return { message: `Overtime validated: ${o.hours}h = ₦${o.amount}. Awaiting approval.` };
    },
    ["/payroll"],
  );
}
export async function approveOvertimeAction(id: string, reason?: string) {
  return act(
    "payroll.inputs.approve",
    async (ctx) => {
      await inp.approveOvertime(ctx, id, undefined, { reason });
      return { message: "Overtime approved." };
    },
    ["/payroll"],
  );
}
export async function createDeductionAction(v: V) {
  return act(
    "payroll.inputs",
    async (ctx) => {
      await inp.createDeduction(ctx, v as never);
      return { message: "Deduction recorded — awaiting approval." };
    },
    ["/payroll"],
  );
}
export async function approveDeductionAction(id: string, reason?: string) {
  return act(
    "payroll.inputs.approve",
    async (ctx) => {
      await inp.approveDeduction(ctx, id, { reason });
      return { message: "Deduction approved." };
    },
    ["/payroll"],
  );
}
export async function createArrearsAction(v: V) {
  return act(
    "payroll.inputs",
    async (ctx) => {
      const a = await inp.createArrears(ctx, v as never);
      return {
        message: `Arrears calculated: gross ₦${a.grossImpact}, net ₦${a.netImpact}. Awaiting approval.`,
      };
    },
    ["/payroll"],
  );
}
export async function approveArrearsAction(id: string, reason?: string) {
  return act(
    "payroll.inputs.approve",
    async (ctx) => {
      await inp.approveArrears(ctx, id, { reason });
      return { message: "Arrears approved — will be included in the next payroll calculation." };
    },
    ["/payroll"],
  );
}
export async function createOtherEarningAction(v: V) {
  return act(
    "payroll.inputs",
    async (ctx) => {
      await inp.createOtherEarning(ctx, {
        ...(v as Record<string, unknown>),
        taxable: v.taxable !== false,
      } as never);
      return { message: "Earning recorded — awaiting approval." };
    },
    ["/payroll"],
  );
}
export async function approveOtherEarningAction(id: string, reason?: string) {
  return act(
    "payroll.inputs.approve",
    async (ctx) => {
      await inp.approveOtherEarning(ctx, id, { reason });
    },
    ["/payroll"],
  );
}
export async function rejectInputAction(
  kind: "overtime" | "deduction" | "arrears" | "otherEarning",
  id: string,
  reason?: string,
) {
  return act(
    "payroll.inputs.approve",
    async (ctx) => {
      await inp.rejectInput(ctx, kind, id, reason ?? "Rejected");
      return { message: "Rejected." };
    },
    ["/payroll"],
  );
}

export async function createPeriodAction(v: V) {
  return act(
    "payroll.run",
    async (ctx) => {
      const p = await pr.createPeriod(ctx, Number(v.year), Number(v.month));
      return { message: `${p.name} opened.` };
    },
    ["/payroll"],
  );
}
export async function runPayrollAction(periodId: string) {
  return act(
    "payroll.run",
    async (ctx) => {
      const r = await pr.runPayroll(ctx, periodId);
      return {
        message: `Payroll calculated for ${r.employeeCount} employees (calculation #${r.calculationCount}).`,
        redirectTo: `/payroll/runs/${r.id}`,
      };
    },
    ["/payroll", "/"],
  );
}
export async function submitRunAction(id: string) {
  return act(
    "payroll.run",
    async (ctx) => {
      await pr.submitForApproval(ctx, id);
      return { message: "Submitted to Finance for approval." };
    },
    ["/payroll"],
  );
}
export async function approveRunAction(id: string, examination?: string) {
  return act(
    "payroll.approve",
    async (ctx) => {
      await pr.approveRun(ctx, id, { examination });
      return { message: "Payroll approved." };
    },
    ["/payroll"],
  );
}
export async function reviewRunAction(id: string, comments?: string) {
  return act(
    "payroll.review",
    async (ctx) => {
      await pr.reviewRun(ctx, id, { comments });
      return { message: "Payroll reviewed. It can now be submitted for approval." };
    },
    ["/payroll"],
  );
}
export async function withdrawReviewAction(id: string, reason?: string) {
  return act(
    "payroll.review",
    async (ctx) => {
      await pr.withdrawReview(ctx, id, reason ?? "");
      return { message: "Review withdrawn; the payroll is back with the preparer." };
    },
    ["/payroll"],
  );
}
export async function returnRunAction(id: string, reason?: string) {
  return act(
    "payroll.approve",
    async (ctx) => {
      await pr.returnRun(ctx, id, reason ?? "");
      return { message: "Payroll returned for correction; period re-opened." };
    },
    ["/payroll"],
  );
}
export async function issuePayslipsAction(id: string) {
  return act(
    "payroll.issue",
    async (ctx) => {
      await issue.issuePayslips(ctx, id);
      return { message: "Payslips issued. Employees and the client can now see them." };
    },
    ["/payroll", "/portal", "/me"],
  );
}
export async function lockRunAction(id: string) {
  return act(
    "payroll.lock",
    async (ctx) => {
      await pr.lockRun(ctx, id);
      return { message: "Payroll locked. Operational changes for this period are now blocked." };
    },
    ["/payroll", "/"],
  );
}
export async function explainIssueAction(id: string, explanation?: string) {
  return act(
    "payroll.run",
    async (ctx) => {
      await controls.explainIssue(ctx, id, explanation ?? "");
      return { message: "Explanation recorded." };
    },
    ["/payroll"],
  );
}
export async function signOffReconciliationAction(id: string, note?: string) {
  return act(
    "payroll.run",
    async (ctx) => {
      await controls.signOffReconciliation(ctx, id, note);
      return { message: "Reconciliation signed off." };
    },
    ["/payroll"],
  );
}
export async function recordTieOutAction(id: string) {
  return act(
    "payment.manage",
    async (ctx) => {
      await tieOut.recordTieOut(ctx, id);
      return { message: "Tie-out recorded. The payroll is now Reconciled." };
    },
    ["/payroll", "/payments"],
  );
}
/** Stage 1 of the two-stage reconciliation: certifies the payroll as reconciled BEFORE payment. Until it is done no batch can be released. */
export async function certifyPrePaymentAction(id: string) {
  return act(
    "payroll.reconcile",
    async (ctx) => {
      await tieOut.certifyPrePayment(ctx, id);
      return { message: "Certified as reconciled before payment. The payment batches can now be released." };
    },
    ["/payroll", "/payments"],
  );
}
const ticked = (x: unknown) => x === true || x === "on" || x === "true";
export async function requestExceptionAction(runId: string, v: V) {
  return act("payroll.exception.request", async (ctx) => {
    await soleOp.requestException(ctx, runId, ticked(v.acknowledged), String(v.reason ?? ""));
    return { message: "Exception granted for this payroll only. You can now submit and approve it; an independent review must follow within five working days." };
  }, ["/payroll"]);
}
export async function cancelExceptionAction(exceptionId: string, reason?: string) {
  return act("payroll.exception.request", async (ctx) => {
    await soleOp.cancelException(ctx, exceptionId, reason ?? "");
    return { message: "Exception cancelled." };
  }, ["/payroll"]);
}
export async function completeExceptionReviewAction(exceptionId: string, v: V) {
  return act("payroll.review", async (ctx) => {
    await soleOp.completeIndependentReview(ctx, exceptionId, v.outcome === "CONCERNS" ? "CONCERNS" : "CONFIRMED", String(v.notes ?? ""));
    return { message: "Independent review recorded." };
  }, ["/payroll"]);
}
export async function requestWaiverAction(runId: string, v: V) {
  return act("reconciliation.waiver", async (ctx) => {
    // up to three outstanding items; a row left empty is skipped
    const items = [1, 2, 3]
      .map((n) => ({ category: String(v[`item${n}Category`] ?? ""), amount: String(v[`item${n}Amount`] ?? ""), note: String(v[`item${n}Note`] ?? "") }))
      .filter((i) => i.category.trim() || i.amount.trim() || i.note.trim());
    await waivers.requestWaiver(ctx, runId, { reason: String(v.reason ?? ""), investigation: String(v.investigation ?? ""), items });
    return { message: "Waiver asked for. Someone else has to approve it; the payroll is not Reconciled." };
  }, ["/payroll"]);
}
export async function approveWaiverAction(waiverId: string) {
  return act("reconciliation.waiver", async (ctx) => {
    await waivers.approveWaiver(ctx, waiverId, "");
    return { message: "Waiver approved. The payroll is not Reconciled: the follow-up stays open until it is tied out." };
  }, ["/payroll"]);
}
export async function rejectWaiverAction(waiverId: string, reason?: string) {
  return act("reconciliation.waiver", async (ctx) => {
    await waivers.rejectWaiver(ctx, waiverId, reason ?? "");
    return { message: "Waiver rejected." };
  }, ["/payroll"]);
}
export async function withdrawWaiverAction(waiverId: string) {
  return act("reconciliation.waiver", async (ctx) => {
    await waivers.withdrawWaiver(ctx, waiverId);
    return { message: "Waiver withdrawn." };
  }, ["/payroll"]);
}
export async function raiseFindingAction(runId: string, v: V) {
  return act("reconciliation.finding.raise", async (ctx) => {
    await findings.raiseFinding(ctx, runId, String(v.category ?? ""), String(v.description ?? ""), v.amount ? String(v.amount) : null);
    return { message: "Critical finding raised. It blocks this payroll's waiver and tie-out until it is resolved." };
  }, ["/payroll"]);
}
export async function resolveFindingAction(findingId: string, resolution?: string) {
  return act("reconciliation.waiver", async (ctx) => {
    await findings.resolveFinding(ctx, findingId, resolution ?? "");
    return { message: "Critical finding resolved." };
  }, ["/payroll"]);
}
export async function setVariancePolicyAction(v: V) {
  return act(
    "settings.manage",
    async (ctx) => {
      await controls.setVariancePolicy(ctx, v as never);
      return { message: "Payroll control settings saved." };
    },
    ["/payroll"],
  );
}
export async function overrideIssueAction(id: string, reason?: string) {
  return act(
    "payroll.override",
    async (ctx) => {
      await pr.overrideIssue(ctx, id, reason ?? "");
      return { message: "Issue overridden with documented reason." };
    },
    ["/payroll"],
  );
}
export async function createSupplementaryAction(v: V) {
  return act(
    "payroll.run",
    async (ctx) => {
      const r = await pr.createSupplementaryRun(
        ctx,
        String(v.periodId),
        String(v.description ?? "Supplementary payroll"),
      );
      return {
        message: `Supplementary run #${r.runNumber} calculated.`,
        redirectTo: `/payroll/runs/${r.id}`,
      };
    },
    ["/payroll"],
  );
}

export async function createBatchesAction(runId: string) {
  return act(
    "payment.manage",
    async (ctx) => {
      const b = await pay.createPaymentBatches(ctx, runId);
      return { message: `${b.length} payment batch(es) created.` };
    },
    ["/payments", "/payroll"],
  );
}
/** Releases a payment hold with a written reason (payroll controls P5). */
export async function resolvePaymentHoldAction(id: string, reason?: string) {
  return act(
    "payment.manage",
    async (ctx) => {
      await integrity.resolvePaymentException(ctx, id, reason ?? "");
      return { message: "Hold released." };
    },
    ["/payments"],
  );
}
/** Marks one payment PAID, FAILED or REJECTED by hand, with the reason. */
export async function recordPaymentOutcomeAction(id: string, outcome: "PAID" | "FAILED" | "REJECTED", reason?: string) {
  return act(
    "payment.manage",
    async (ctx) => {
      await integrity.recordPaymentOutcome(ctx, id, outcome, { reason: reason ?? "" });
      return { message: `Payment marked ${outcome.toLowerCase()}.` };
    },
    ["/payments", "/payroll"],
  );
}
/** A paid salary the bank sent back, with the bank's reference for the return (docs/plans/returned-salary-payment.md). */
export async function recordReturnedPaymentAction(id: string, v: V) {
  return act(
    "payment.manage",
    async (ctx) => {
      await integrity.recordPaymentOutcome(ctx, id, "RETURNED", { reason: String(v.reason ?? ""), evidence: String(v.evidence ?? "") });
      return { message: "Return recorded. The salary is owed again." };
    },
    ["/payments", "/payroll"],
  );
}
/** Confirms a payment already marked paid with the bank's own reference, which is proof (docs/plans/statement-upload-proof.md). */
export async function confirmPaymentAction(id: string, v: V) {
  return act(
    "payment.manage",
    async (ctx) => {
      await integrity.confirmPaymentPaid(ctx, id, { reason: String(v.reason ?? ""), evidence: String(v.evidence ?? "") });
      return { message: "Payment confirmed paid with the bank's reference." };
    },
    ["/payments", "/payroll"],
  );
}
/** A rejected payment paid by cheque, cash or a separate transfer: one person asks, another approves (docs/plans/cancel-payment.md). */
export async function requestPaidOutsideBankAction(id: string, v: V) {
  return act(
    "payment.manage",
    async (ctx) => {
      await outsideBank.requestPaidOutsideBank(ctx, id, { reference: String(v.reference ?? ""), reason: String(v.reason ?? "") });
      return { message: "Sent for approval. Someone else who can approve payroll has to approve it." };
    },
    ["/payments"],
  );
}
export async function approvePaidOutsideBankAction(requestId: string) {
  return act(
    "payroll.approve",
    async (ctx) => {
      await outsideBank.approvePaidOutsideBank(ctx, requestId);
      return { message: "Payment recorded as paid outside the bank." };
    },
    ["/payments", "/payroll"],
  );
}
export async function declinePaidOutsideBankAction(requestId: string, note?: string) {
  return act(
    "payroll.approve",
    async (ctx) => {
      await outsideBank.declinePaidOutsideBank(ctx, requestId, note ?? "");
      return { message: "Request declined." };
    },
    ["/payments"],
  );
}
/** Tries a failed payment again as a new payment in a new batch. */
export async function retryPaymentAction(id: string) {
  return act(
    "payment.manage",
    async (ctx) => {
      await integrity.retryPayment(ctx, id);
      return { message: "A new payment was made in a new batch." };
    },
    ["/payments", "/payroll"],
  );
}
export async function markBatchPaidAction(id: string) {
  return act(
    "payment.manage",
    async (ctx) => {
      await pay.markBatchPaid(ctx, id);
      return { message: "Batch marked paid." };
    },
    ["/payments", "/payroll"],
  );
}
export async function reconcileAction(v: V) {
  return act(
    "payment.manage",
    async (ctx) => {
      const r = await pay.reconcileBatch(ctx, String(v.batchId), String(v.csv ?? ""));
      return {
        message:
          `Matched ${r.matched}; ${r.unmatchedStatementLines.length} unmatched statement line(s); ${r.outstandingTransactions} outstanding.` +
          (r.matchedWithoutStatus ? ` ${r.matchedWithoutStatus} had no status, so they are not proof of payment.` : ""),
      };
    },
    ["/payments"],
  );
}
export async function generateRemittancesAction(runId: string) {
  return act(
    "payment.manage",
    async (ctx) => {
      await pay.generateRemittances(ctx, runId);
      return { message: "PAYE and pension remittance schedules generated." };
    },
    ["/payments"],
  );
}
export async function markRemittedAction(id: string, reference?: string) {
  return act(
    "payment.manage",
    async (ctx) => {
      await pay.markRemitted(ctx, id, reference ?? "");
    },
    ["/payments"],
  );
}

/** Guided first PAYE setup, step 4: what is wrong with the schedule typed in. Writes nothing. */
export async function checkPayeSetupAction(raw: V) {
  return act("settings.manage", async (ctx) => {
    const r = await payeSetup.checkPayeSetup(ctx, raw);
    return { message: r.errors.length ? `${r.errors.length} problem(s) to fix.` : "No problems found.", data: r };
  });
}

/** Step 5: a sample month worked by the payroll's own function. Writes nothing. */
export async function previewPayeSetupAction(raw: V, sample: V) {
  return act("settings.manage", async (ctx) => ({ message: "Sample worked. Nothing was saved.", data: await payeSetup.previewPayeSetup(ctx, raw, sample) }));
}

/** Step 6: save as a draft (switched off). It goes live only after HR and Finance verify it and it is published. */
export async function saveDraftPayeAction(raw: V) {
  return act(
    "settings.manage",
    async (ctx) => {
      await payeSetup.saveDraftPaye(ctx, raw);
      return { message: "Saved as a draft. It is switched off until HR and Finance have verified it and it has been published." };
    },
    ["/settings/statutory", "/settings/statutory/setup-paye", "/payroll/periods", "/payroll/runs"],
  );
}

export async function createTaxRuleAction(raw: V) {
  return act(
    "settings.manage",
    async (ctx) => {
      await stat.createTaxRuleVersion(ctx, raw as never);
      return { message: "New PAYE rule version created; previous version end-dated." };
    },
    ["/settings/statutory", "/payroll/paye"],
  );
}
export async function loadStarterPackAction() {
  return act(
    "settings.manage",
    async (ctx) => {
      const r = await pack.loadNigeria2026Pack(ctx);
      return { message: r.created.length ? "The Nigeria 2026 starter pack is loaded as drafts. Nothing is used for pay until you check and activate each one." : "The starter pack was already loaded. Nothing changed." };
    },
    ["/settings/statutory/starter-pack"],
  );
}
export async function activatePackDraftAction(kind: string, v: V) {
  return act(
    "settings.manage",
    async (ctx) => {
      const values = v as Record<string, unknown>;
      const entries = Object.fromEntries(Object.entries(values).filter(([k]) => k.startsWith("entry_")).map(([k, x]) => [k.slice(6), x]));
      const r = await pack.activatePackDraft(ctx, { kind: kind as never, verifiedBy: String(values.verifiedBy ?? ""), verifiedOn: String(values.verifiedOn ?? ""), source: String(values.source ?? ""), confirmEndDates: values.confirmEndDates === true, confirmProposals: values.confirmProposals === true, entries });
      return { message: r.goesLiveOnlyAfterLibraryVerification ? "A draft PAYE rule was created. It goes live only after HR and Finance verify it in the statutory rule library." : "The rule was created from the draft, and who checked it, when, and against what is recorded." };
    },
    ["/settings/statutory", "/settings/statutory/starter-pack", "/payroll/periods", "/payroll/runs"],
  );
}
export async function createPensionRuleAction(v: V) {
  return act(
    "settings.manage",
    async (ctx) => {
      await stat.createPensionRule(ctx, {
        ...(v as Record<string, unknown>),
        pensionableCodes: String(v.pensionableCodes ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      } as never);
      return { message: "New pension rule version created." };
    },
    ["/settings/statutory"],
  );
}
export async function createPayrollRuleAction(v: V) {
  return act(
    "settings.manage",
    async (ctx) => {
      await stat.createPayrollRule(ctx, v as never);
      return { message: "New payroll rule version created." };
    },
    ["/settings/payroll-rules"],
  );
}
export async function createEmployerCostRuleAction(v: V) {
  return act(
    "settings.manage",
    async (ctx) => {
      await stat.createEmployerCostRule(ctx, v as never);
      return { message: "New employer cost rule version created." };
    },
    ["/settings/employer-costs"],
  );
}
