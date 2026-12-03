/**
 * HR analytics, PIECE A7 (the founder's choices of 2026-12-03): alerts, and the monthly email.
 *
 * An alert is raised when a month's scorecard figure misses its target (the A4 and A5 targets). A figure with no target, no figure, or no "better" direction never alerts. One alert per company,
 * figure and month: raised once, never raised again, so resolving or dismissing one is never undone by the next check. Each alert can be given an owner, a due day and a status (open, in progress,
 * resolved, dismissed) with a note; resolving or dismissing needs a note. The monthly email goes to the same people as the HR digest (the active HR administrators and the extra addresses in the HR
 * policy) and names each figure with its value and target; it never names a person, and each alert is mailed once.
 *
 * Seeing the alerts needs `analytics.view`; checking the figures and following an alert up need `metric.target.manage` (the right to set targets). The audit log keeps ids, the figure, the month and the
 * status, never the note. The scheduled job reads the figures as a read-only system user (an auditor), never as a person.
 */
import { z } from "zod";
import type { Ctx } from "@/lib/auth/context";
import { d, iso } from "@/lib/dates";
import { logger } from "@/lib/logger";
import { sendEmail } from "@/lib/email";
import { defaultMonth, parseMonth } from "@/lib/hr-metrics";
import { ALERT_NOTE_MAX, ALERT_STATUSES, alertCandidates, alertOverdue, alertTransitionAllowed, noteRequired, renderAlertEmail, SCORECARD_DEFINITIONS, type AlertStatus, type ScorecardUnit } from "@/lib/scorecard";
import { assertCan, BusinessError, db } from "./_base";
import { logAudit } from "./audit";
import { entitledOrgs } from "./entitlement-switch";
import { getHrPolicy, todayUtc } from "./hr-policy";
import { scorecard } from "./scorecard";

const BAD_MONTH = "That month isn't valid. Use the form 2026-10.";
const nameOf = (id: string) => SCORECARD_DEFINITIONS.find((x) => x.id === id)?.name ?? id;

/** The read-only system user the scheduled job reads the figures as: an auditor, who can open analytics and change nothing. */
export const alertsSystemCtx = (orgId: string): Ctx => ({ userId: "system:analytics-alerts", orgId, role: "AUDITOR", name: "System (analytics alerts)", email: "", employeeId: null });

/**
 * Looks at a month's scorecard and raises an alert for each figure that misses its target and has none yet. Safe to run again: it only adds. A frozen month is judged on its frozen figures.
 */
export async function raiseAlerts(ctx: Ctx, monthInput: string, today: string = iso(todayUtc())) {
  assertCan(ctx, "analytics.view");
  const month = parseMonth(monthInput);
  if (!month) throw new BusinessError(BAD_MONTH);
  const view = await scorecard(ctx, month, today);
  const candidates = alertCandidates(view.rows);
  const have = new Set((await db.analyticsAlert.findMany({ where: { organizationId: ctx.orgId, month }, select: { metricId: true } })).map((a) => a.metricId));
  let raised = 0;
  for (const c of candidates) {
    if (have.has(c.metricId)) continue;
    const made = await db.analyticsAlert.createMany({ data: [{ organizationId: ctx.orgId, metricId: c.metricId, month, unit: c.unit, value: c.value, target: c.target }], skipDuplicates: true });
    if (made.count === 1) {
      raised++;
      await logAudit(ctx, { action: "ANALYTICS_ALERT_RAISE", entity: "AnalyticsAlert", newValue: { metricId: c.metricId, month } });
    }
  }
  return { month, raised, missing: candidates.length };
}

export interface AlertRow {
  id: string;
  metricId: string;
  name: string;
  unit: ScorecardUnit;
  month: string;
  value: number;
  target: number;
  status: AlertStatus;
  ownerUserId: string | null;
  ownerName: string | null;
  dueOn: string | null;
  note: string | null;
  overdue: boolean;
  raisedAt: string;
}

/** The alerts, newest month first. With a month, only that month's. */
export async function listAlerts(ctx: Ctx, opts: { month?: string | null; today?: string } = {}): Promise<AlertRow[]> {
  assertCan(ctx, "analytics.view");
  const month = opts.month ? parseMonth(opts.month) : null;
  if (opts.month && !month) throw new BusinessError(BAD_MONTH);
  const today = opts.today ?? iso(todayUtc());
  const rows = await db.analyticsAlert.findMany({ where: { organizationId: ctx.orgId, ...(month ? { month } : {}) }, orderBy: [{ month: "desc" }, { metricId: "asc" }], take: 500 });
  return rows.map((r) => ({
    id: r.id,
    metricId: r.metricId,
    name: nameOf(r.metricId),
    unit: r.unit as ScorecardUnit,
    month: r.month,
    value: Number(r.value),
    target: Number(r.target),
    status: r.status as AlertStatus,
    ownerUserId: r.ownerUserId,
    ownerName: r.ownerName,
    dueOn: r.dueOn ? iso(r.dueOn) : null,
    note: r.note,
    overdue: alertOverdue(r.status as AlertStatus, r.dueOn ? iso(r.dueOn) : null, today),
    raisedAt: r.raisedAt.toISOString(),
  }));
}

/** The people an alert can be given to: active staff users of the company (not employees using self-service, nor client users). Names and roles only. */
export async function alertOwnerOptions(ctx: Ctx) {
  assertCan(ctx, "metric.target.manage");
  const users = await db.user.findMany({ where: { organizationId: ctx.orgId, active: true, role: { notIn: ["EMPLOYEE", "CLIENT_APPROVER", "CLIENT_HR"] } }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" }, take: 500 });
  return users.map((u) => ({ value: u.id, label: `${u.name} (${u.role.replace(/_/g, " ").toLowerCase()})` }));
}

const updateSchema = z.object({
  status: z.enum(ALERT_STATUSES).optional(),
  ownerUserId: z.string().min(1).nullable().optional(),
  dueOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Give the due day as a real date, like 2026-12-15.")
    .nullable()
    .optional(),
  note: z.string().trim().max(ALERT_NOTE_MAX, `The note can be at most ${ALERT_NOTE_MAX} characters.`).nullable().optional(),
});

/** Gives an alert an owner, a due day, a status and a note. Resolving or dismissing needs a note. A closed alert can only be reopened. */
export async function updateAlert(ctx: Ctx, id: string, raw: z.input<typeof updateSchema>) {
  assertCan(ctx, "metric.target.manage");
  const v = updateSchema.parse(raw);
  const a = await db.analyticsAlert.findFirst({ where: { id, organizationId: ctx.orgId } });
  if (!a) throw new BusinessError("Alert not found.");
  const from = a.status as AlertStatus;
  const to = v.status ?? from;
  if (to !== from && !alertTransitionAllowed(from, to)) throw new BusinessError(`A ${from.toLowerCase().replace("_", " ")} alert cannot be changed to ${to.toLowerCase().replace("_", " ")}.`);
  const note = v.note === undefined ? a.note : v.note?.trim() || null;
  if (to !== from && noteRequired(to) && !note) throw new BusinessError("Write a note saying why before you resolve or dismiss an alert.");
  // a closed alert keeps its owner, due day and note; only reopening changes it
  if ((from === "RESOLVED" || from === "DISMISSED") && to === from && (v.ownerUserId !== undefined || v.dueOn !== undefined || v.note !== undefined)) throw new BusinessError("A closed alert cannot be edited. Reopen it first.");
  let owner: { id: string; name: string } | null | undefined;
  if (v.ownerUserId === null) owner = null;
  else if (v.ownerUserId) {
    const u = await db.user.findFirst({ where: { id: v.ownerUserId, organizationId: ctx.orgId, active: true, role: { notIn: ["EMPLOYEE", "CLIENT_APPROVER", "CLIENT_HR"] } }, select: { id: true, name: true } });
    if (!u) throw new BusinessError("Choose an active member of staff as the owner.");
    owner = u;
  }
  let dueOn: Date | null | undefined;
  if (v.dueOn === null) dueOn = null;
  else if (v.dueOn) {
    if (iso(d(v.dueOn)) !== v.dueOn) throw new BusinessError("Give the due day as a real date, like 2026-12-15.");
    dueOn = d(v.dueOn);
  }
  const next = await db.analyticsAlert.update({
    where: { id },
    data: {
      status: to,
      note,
      ...(owner === undefined ? {} : { ownerUserId: owner?.id ?? null, ownerName: owner?.name ?? null }),
      ...(dueOn === undefined ? {} : { dueOn }),
      updatedBy: ctx.name,
    },
  });
  await logAudit(ctx, {
    action: "ANALYTICS_ALERT_UPDATE",
    entity: "AnalyticsAlert",
    entityId: id,
    oldValue: { status: from, ownerUserId: a.ownerUserId, dueOn: a.dueOn ? iso(a.dueOn) : null },
    newValue: { metricId: a.metricId, month: a.month, status: next.status, ownerUserId: next.ownerUserId, dueOn: next.dueOn ? iso(next.dueOn) : null },
  });
  return next;
}

// ───────────────────────────── the monthly email ─────────────────────────────

export interface AlertMailResult {
  organization: string;
  month: string;
  raised: number;
  sent: number;
  recipients: string[];
  failed: string[];
  skipped?: string;
}

/**
 * For one company: checks last month's figures, raises what is missing, and emails the HR digest recipients about the alerts not yet mailed. Never an empty email. Each alert is marked mailed only
 * when at least one recipient received it, so a failed send is tried again next time.
 */
export async function runAlertsForOrg(orgId: string, opts: { now?: Date; month?: string } = {}): Promise<AlertMailResult> {
  const now = opts.now ?? new Date();
  const today = iso(now);
  const month = opts.month ?? defaultMonth(now);
  const org = await db.organization.findUniqueOrThrow({ where: { id: orgId }, select: { name: true } });
  const result: AlertMailResult = { organization: org.name, month, raised: 0, sent: 0, recipients: [], failed: [] };
  const sys = alertsSystemCtx(orgId);
  result.raised = (await raiseAlerts(sys, month, today)).raised;

  const policy = await getHrPolicy(orgId);
  if (!policy.reminderEmailsEnabled) return { ...result, skipped: "Reminder emails are switched off in the HR policy." };
  const pending = await db.analyticsAlert.findMany({ where: { organizationId: orgId, month, emailedAt: null, status: { in: ["OPEN", "IN_PROGRESS"] } }, orderBy: { metricId: "asc" } });
  if (!pending.length) return { ...result, skipped: "No alert is waiting to be mailed." };
  const admins = await db.user.findMany({ where: { organizationId: orgId, role: "HR_ADMIN", active: true }, select: { email: true } });
  const recipients = [...new Set([...admins.map((a) => a.email), ...policy.reminderExtraEmails].map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (!recipients.length) return { ...result, skipped: "There is nobody to send it to: no active HR administrator and no extra addresses." };

  const mail = renderAlertEmail({ orgName: org.name, month, alerts: pending.map((a) => ({ metricId: a.metricId, name: nameOf(a.metricId), unit: a.unit as ScorecardUnit, value: Number(a.value), target: Number(a.target) })), appUrl: process.env.APP_URL ?? "http://localhost:3000" });
  for (const to of recipients) {
    try {
      await sendEmail({ to, ...mail });
      result.sent++;
      result.recipients.push(to);
    } catch (e) {
      logger.error("analytics_alert_send_failed", { to, error: e });
      result.failed.push(to);
    }
  }
  if (result.sent) {
    await db.analyticsAlert.updateMany({ where: { id: { in: pending.map((p) => p.id) } }, data: { emailedAt: now } });
    await db.auditLog.create({
      data: { organizationId: orgId, userName: "System (analytics alerts)", action: "ANALYTICS_ALERT_EMAIL", entity: "AnalyticsAlert", newValue: { month, alerts: pending.length, recipients: result.sent, failed: result.failed.length } },
    });
  }
  return result;
}

/** The scheduled job: every company that has the HR module, in turn. One company failing never stops the rest. */
export async function runAlertsForAllOrgs(now = new Date()): Promise<AlertMailResult[]> {
  const everyone = await db.organization.findMany({ select: { id: true, name: true } });
  const allowed = new Set(await entitledOrgs(everyone.map((o) => o.id), "analytics-alerts"));
  const out: AlertMailResult[] = [];
  for (const o of everyone.filter((x) => allowed.has(x.id))) {
    try {
      out.push(await runAlertsForOrg(o.id, { now }));
    } catch (e) {
      logger.error("analytics_alerts_org_failed", { organization: o.name, error: e });
      out.push({ organization: o.name, month: defaultMonth(now), raised: 0, sent: 0, recipients: [], failed: [], skipped: "Failed: see the server log." });
    }
  }
  return out;
}
