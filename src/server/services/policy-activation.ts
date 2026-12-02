/**
 * Legal governance, PIECE G2 (docs/plans/legal-governance-g2-explain-back.md; the founder's choices of 2026-12-03): the activation gate's workflow.
 *
 * In a PRODUCTION company (a bureau's client with an ACTIVE engagement, or a company a super administrator has flagged) hourly pay and the recovery of overpaid holiday pay can be switched ON only here: someone with the settings right ASKS, with a reason, while
 * the legal reviews are recorded as approved as built (P1 to P5 for hourly pay, P6 for the recovery); a DIFFERENT person the founder has granted the right APPROVES (or declines), the gate is looked at again, and only then is the switch made, by the same
 * function the direct switch uses. Every attempt is kept, refused ones too: who, why, what the gate said, who decided. "Approved with amendments" and "conflict" do not open the gate, and neither does the founder's decision on a conflict. The audit log
 * holds ids, the kind and the policies, never the reasons typed (they are on the activation record).
 *
 * Nothing here records a review or says that a policy is legally approved: it reads the status the adviser's review was recorded with (piece G1).
 */
import type { Ctx } from "@/lib/auth/context";
import { ACTIVATION_KINDS, ACTIVATION_LABELS, blockersText, gateSnapshot, reasonProblem, REQUIRED_POLICIES, assessGate, type ActivationKind, type PolicyStatuses, type PolicyValues } from "@/lib/policy-activation";
import type { Prisma } from "@prisma/client";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { applyHolidayRecoveryEnabled } from "./holiday-recovery";
import { applyHourlyPayEnabled } from "./hourly-pay";
import { gateFor, isProductionOrg, policyChecks, productionFacts, switchesOn } from "./policy-gate";
import { canApproveActivation } from "./policy-register";

// ─────────────── the production flag ───────────────

/** A super administrator marks the company in context as a production company (or takes the mark off), with a reason. Only the founder: the permission is kept away from the company administrator. A bureau client with an ACTIVE engagement is production anyway. */
export async function setProductionFlag(ctx: Ctx, on: boolean, reason: string) {
  assertCan(ctx, "policy.production.set");
  const problem = reasonProblem(reason, on ? "marking this company as a production company" : "taking the production mark off this company");
  if (problem) throw new BusinessError(problem);
  return db.$transaction(async (tx) => {
    const org = await tx.organization.findUnique({ where: { id: ctx.orgId }, select: { id: true, isProduction: true } });
    if (!org) throw new BusinessError("Company not found.");
    if (org.isProduction === on) throw new BusinessError(`This company is already ${on ? "" : "not "}marked as a production company.`);
    const row = await tx.organization.update({ where: { id: ctx.orgId }, data: { isProduction: on, productionSetBy: ctx.name, productionSetAt: new Date() } });
    await logAudit(ctx, { action: "PRODUCTION_FLAG_CHANGED", entity: "Organization", entityId: ctx.orgId, oldValue: { isProduction: org.isProduction }, newValue: { isProduction: on }, reason: reason.trim() }, tx);
    return row;
  });
}

// ─────────────── asking ───────────────

const gateRows = (kind: ActivationKind, statuses: PolicyStatuses, values: PolicyValues) => gateSnapshot(kind, statuses, values) as unknown as Prisma.InputJsonValue;

/**
 * Asks for hourly pay or the recovery to be switched on in a production company. When the gate is closed the attempt is kept as REFUSED and the refusal names the policies that hold it back; when it is open the request waits for a second person.
 * It never switches anything on by itself.
 */
export async function requestActivation(ctx: Ctx, kind: ActivationKind, reason: string) {
  assertCan(ctx, "settings.manage");
  if (!ACTIVATION_KINDS.includes(kind)) throw new BusinessError("Choose which switch to ask for.");
  const problem = reasonProblem(reason, "asking for this switch to be turned on");
  if (problem) throw new BusinessError(problem);
  if (!(await isProductionOrg(ctx.orgId))) throw new BusinessError("This is not a production company, so nothing needs approving: the switch can be turned on directly.");
  const { statuses, values } = await policyChecks(ctx.orgId);
  const outcome = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`policy-activation:${ctx.orgId}:${kind}`}))`;
    const { hourlyOn, recoveryOn } = await switchesOn(ctx.orgId, tx);
    if (kind === "HOURLY_PAY_ON" ? hourlyOn : recoveryOn) throw new BusinessError(`${ACTIVATION_LABELS[kind].subject} is already on for this company.`);
    if (kind === "HOLIDAY_RECOVERY_ON" && !hourlyOn) throw new BusinessError("Hourly pay is not switched on for this company, so the recovery cannot be asked for yet.");
    if (await tx.policyActivation.findFirst({ where: { organizationId: ctx.orgId, kind, status: "REQUESTED" }, select: { id: true } })) throw new BusinessError("A request for this switch is already waiting for approval.");
    const gate = assessGate(kind, statuses, values);
    const base = { organizationId: ctx.orgId, kind, reason: reason.trim(), requestedBy: ctx.name, requestedByUserId: ctx.userId, gateAtRequest: gateRows(kind, statuses, values) };
    if (!gate.open) {
      const row = await tx.policyActivation.create({ data: { ...base, status: "REFUSED", decisionReason: blockersText(gate.blockers), decidedAt: new Date() } });
      await logAudit(ctx, { action: "POLICY_ACTIVATION_REFUSED", entity: "PolicyActivation", entityId: row.id, newValue: { kind, at: "request", policies: gate.blockers.map((b) => b.ref) } }, tx);
      return { row, refusal: blockersText(gate.blockers) };
    }
    const row = await tx.policyActivation.create({ data: { ...base, status: "REQUESTED" } });
    await logAudit(ctx, { action: "POLICY_ACTIVATION_REQUESTED", entity: "PolicyActivation", entityId: row.id, newValue: { kind } }, tx);
    return { row, refusal: null };
  });
  if (outcome.refusal) throw new BusinessError(`${ACTIVATION_LABELS[kind].title} is refused: the legal reviews are not all recorded as approved as built. ${outcome.refusal} The attempt is kept in the record.`);
  return outcome.row;
}

// ─────────────── deciding ───────────────

/**
 * A different person, granted the right to approve, approves or declines a request. Approving looks at the gate AGAIN (a review may have changed since the request): a closed gate refuses the request and keeps the refusal. Only an approval with the gate
 * open switches the setting on, in the same transaction as the record that says so.
 */
export async function decideActivation(ctx: Ctx, id: string, decision: "APPROVE" | "DECLINE", reason: string) {
  if (!(await canApproveActivation(ctx))) throw new BusinessError("You have not been granted the right to approve an activation: the founder grants it to named people (Compliance, Who may record a review).");
  const act = await db.policyActivation.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!act) throw new BusinessError("That activation request was not found.");
  if (act.status !== "REQUESTED") throw new BusinessError(`That request is already ${act.status.toLowerCase()}.`);
  if (act.requestedByUserId === ctx.userId) throw new BusinessError("You asked for this switch, so someone else has to approve or decline it.");
  const problem = reasonProblem(reason, decision === "APPROVE" ? "approving this switch" : "declining this switch");
  if (problem) throw new BusinessError(problem);
  const decided = { decidedBy: ctx.name, decidedByUserId: ctx.userId, decidedAt: new Date(), decisionReason: reason.trim() };

  if (decision === "DECLINE") {
    return db.$transaction(async (tx) => {
      const claimed = await tx.policyActivation.updateMany({ where: { id, status: "REQUESTED" }, data: { status: "DECLINED", ...decided } });
      if (claimed.count !== 1) throw new BusinessError("That request has already been decided.");
      await logAudit(ctx, { action: "POLICY_ACTIVATION_DECLINED", entity: "PolicyActivation", entityId: id, newValue: { kind: act.kind } }, tx);
      return tx.policyActivation.findUniqueOrThrow({ where: { id } });
    });
  }

  // approving: the gate is looked at again, now
  const { gate, statuses, values } = await gateFor(ctx.orgId, act.kind);
  if (!gate.open) {
    await db.$transaction(async (tx) => {
      const claimed = await tx.policyActivation.updateMany({ where: { id, status: "REQUESTED" }, data: { status: "REFUSED", ...decided, decisionReason: blockersText(gate.blockers), gateAtDecision: gateRows(act.kind, statuses, values) } });
      if (claimed.count !== 1) throw new BusinessError("That request has already been decided.");
      await logAudit(ctx, { action: "POLICY_ACTIVATION_REFUSED", entity: "PolicyActivation", entityId: id, newValue: { kind: act.kind, at: "approval", policies: gate.blockers.map((b) => b.ref) } }, tx);
    });
    throw new BusinessError(`That request can't be approved: the legal reviews are not all recorded as approved as built any more. ${blockersText(gate.blockers)} The request is refused and kept in the record.`);
  }
  return db.$transaction(async (tx: Tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`policy-activation:${ctx.orgId}:${act.kind}`}))`;
    const again = await gateFor(ctx.orgId, act.kind, tx);
    if (!again.gate.open) throw new BusinessError(`That request can't be approved: ${blockersText(again.gate.blockers)}`);
    const claimed = await tx.policyActivation.updateMany({ where: { id, status: "REQUESTED" }, data: { status: "APPLIED", ...decided, gateAtDecision: gateRows(act.kind, again.statuses, again.values) } });
    if (claimed.count !== 1) throw new BusinessError("That request has already been decided.");
    if (act.kind === "HOURLY_PAY_ON") await applyHourlyPayEnabled(ctx, tx, true);
    else await applyHolidayRecoveryEnabled(ctx, tx, true, act.reason);
    await logAudit(ctx, { action: "POLICY_ACTIVATION_APPROVED", entity: "PolicyActivation", entityId: id, newValue: { kind: act.kind, requestedByUserId: act.requestedByUserId } }, tx);
    return tx.policyActivation.findUniqueOrThrow({ where: { id } });
  });
}

// ─────────────── what the screen shows ───────────────

export async function activationOverview(ctx: Ctx) {
  assertCan(ctx, "policy.view");
  const [production, checks, on, pending, history, canApprove, org] = await Promise.all([
    productionFacts(ctx.orgId),
    policyChecks(ctx.orgId),
    switchesOn(ctx.orgId),
    db.policyActivation.findMany({ where: { organizationId: ctx.orgId, status: "REQUESTED" }, orderBy: { requestedAt: "asc" } }),
    db.policyActivation.findMany({ where: { organizationId: ctx.orgId }, orderBy: [{ requestedAt: "desc" }, { id: "desc" }], take: 50 }),
    canApproveActivation(ctx),
    db.organization.findUnique({ where: { id: ctx.orgId }, select: { name: true, productionSetBy: true, productionSetAt: true } }),
  ]);
  const kinds = ACTIVATION_KINDS.map((kind) => ({
    kind,
    title: ACTIVATION_LABELS[kind].title,
    what: ACTIVATION_LABELS[kind].what,
    required: REQUIRED_POLICIES[kind],
    on: kind === "HOURLY_PAY_ON" ? on.hourlyOn : on.recoveryOn,
    gate: assessGate(kind, checks.statuses, checks.values),
    pending: pending.find((p) => p.kind === kind) ?? null,
  }));
  return { company: { name: org?.name ?? "", productionSetBy: org?.productionSetBy ?? null, productionSetAt: org?.productionSetAt ?? null }, production, kinds, history, canApprove };
}
