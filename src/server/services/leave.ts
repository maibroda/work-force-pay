import { z } from "zod";
import type { Prisma } from "@prisma/client";
import type { Ctx } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { d, fmtDate, iso } from "@/lib/dates";
import { enteredBy } from "@/lib/second-person";
import { leaveEligibility, workingDatesBetween, type LeaveCycle } from "@/lib/leave";
import { hourlyLeaveDates, hourlyLeaveNotice } from "@/lib/payroll/hourly-leave";
import { assertCan, BusinessError, db, type Tx } from "./_base";
import { logAudit } from "./audit";
import { assertMayApproveEntry } from "./own-entry";
import { assertPeriodEditable, deploymentOn } from "./operations";
import { attendanceGuard } from "./attendance-lock";
import { approvalSettings, LEAVE_APPROVER, snapshot, startStatus, writeRevisions } from "./attendance-history";
import { payrollRuleFor } from "./statutory";

const todayUtc = () => d(iso(new Date()));
const NOT_ON_LEAVE = ["TERMINATED", "RESIGNED", "EXITED", "INACTIVE", "SUSPENDED"];

// ───────────────────────────── Policy ─────────────────────────────

export async function getLeavePolicy(orgId: string, tx: Tx = db) {
  return tx.leavePolicy.upsert({
    where: { organizationId: orgId },
    create: { organizationId: orgId },
    update: {},
  });
}

export const policySchema = z.object({
  annualDays: z.coerce.number().int().min(1).max(60),
  eligibilityMonths: z.coerce.number().int().min(0).max(60),
  workingDaysPerWeek: z.coerce
    .number()
    .int()
    .refine((n) => [5, 6, 7].includes(n), "Must be 5, 6 or 7"),
  /** Paid sick days a year for staff paid by the hour (H14), in the same leave year as annual leave. 0 = paid sick leave is not set up. Left out: unchanged. */
  sickDaysPerYear: z.coerce.number().int().min(0).max(60).optional(),
  /** Whether an employee may ask for UNPAID leave. Left out: unchanged. */
  unpaidLeaveEnabled: z.preprocess((v) => (v === undefined ? undefined : v === true || v === "true" || v === "on"), z.boolean().optional()),
});

export async function updateLeavePolicy(ctx: Ctx, raw: z.input<typeof policySchema>) {
  assertCan(ctx, "leave.manage");
  const v = policySchema.parse(raw);
  const old = await getLeavePolicy(ctx.orgId);
  const next = await db.leavePolicy.update({ where: { organizationId: ctx.orgId }, data: v });
  await logAudit(ctx, {
    action: "LEAVE_POLICY_UPDATE",
    entity: "LeavePolicy",
    entityId: next.id,
    oldValue: old,
    newValue: next,
  });
  return next;
}

// ───────────────────────────── Balances ─────────────────────────────

export interface LeaveBalance {
  /** False until the first entitlement falls due. */
  due: boolean;
  cycle: LeaveCycle | null;
  nextDueDate: Date;
  entitled: number;
  approved: number;
  pending: number;
  remaining: number;
}

function computeBalance(
  emp: { employmentDate: Date },
  policy: { annualDays: number; eligibilityMonths: number },
  requests: Array<{ cycleStart: Date; status: string; workingDays: number }>,
  today: Date,
): LeaveBalance {
  const { cycle, nextDueDate } = leaveEligibility(emp.employmentDate, today, policy.eligibilityMonths);
  if (!cycle)
    return { due: false, cycle: null, nextDueDate, entitled: 0, approved: 0, pending: 0, remaining: 0 };
  const inCycle = requests.filter((r) => r.cycleStart.getTime() === cycle.start.getTime());
  const sum = (status: string) =>
    inCycle.filter((r) => r.status === status).reduce((a, r) => a + r.workingDays, 0);
  const approved = sum("APPROVED");
  const pending = sum("PENDING");
  return {
    due: true,
    cycle,
    nextDueDate,
    entitled: policy.annualDays,
    approved,
    pending,
    remaining: Math.max(0, policy.annualDays - approved - pending),
  };
}

async function balanceFor(tx: Tx, orgId: string, emp: { id: string; employmentDate: Date }, today: Date) {
  const policy = await getLeavePolicy(orgId, tx);
  const requests = await tx.leaveRequest.findMany({
    where: { organizationId: orgId, employeeId: emp.id, status: { in: ["PENDING", "APPROVED"] }, unpaid: false }, // unpaid leave does not use up the annual entitlement
    select: { cycleStart: true, status: true, workingDays: true },
  });
  return { policy, balance: computeBalance(emp, policy, requests, today) };
}

/** Everything the employee-facing "My leave" page needs. */
export async function myLeave(ctx: Ctx) {
  if (!ctx.employeeId) return null;
  const emp = await db.employee.findFirst({ where: { id: ctx.employeeId, organizationId: ctx.orgId } });
  if (!emp) return null;
  const { policy, balance } = await balanceFor(db, ctx.orgId, emp, todayUtc());
  const requests = await db.leaveRequest.findMany({
    where: { organizationId: ctx.orgId, employeeId: emp.id },
    orderBy: { createdAt: "desc" },
  });
  return { employee: emp, policy, balance, requests };
}

// ───────────────────────────── Visibility ─────────────────────────────

/** Employees see their own leave; supervisors see the guards on their beats (and their own). */
function scope(ctx: Ctx): Prisma.LeaveRequestWhereInput {
  const base = { organizationId: ctx.orgId };
  if (ctx.role === "EMPLOYEE") return { ...base, employeeId: ctx.employeeId ?? "__none__" };
  if (ctx.role === "SUPERVISOR")
    return {
      ...base,
      OR: [
        { employee: { currentBeat: { supervisorId: ctx.userId } } },
        ...(ctx.employeeId ? [{ employeeId: ctx.employeeId }] : []),
      ],
    };
  return base;
}

export async function listLeave(ctx: Ctx, filter: { status?: string; employeeId?: string } = {}) {
  assertCan(ctx, "leave.view");
  return db.leaveRequest.findMany({
    where: {
      ...scope(ctx),
      ...(filter.status ? { status: filter.status as never } : {}),
      ...(filter.employeeId ? { employeeId: filter.employeeId } : {}),
    },
    include: { employee: { include: { currentBeat: { include: { client: true } } } } },
    orderBy: [{ status: "asc" }, { startDate: "desc" }],
    take: 500,
  });
}

export async function leaveBalances(ctx: Ctx) {
  assertCan(ctx, "leave.view");
  const today = todayUtc();
  const [policy, employees, requests] = await Promise.all([
    getLeavePolicy(ctx.orgId),
    db.employee.findMany({
      where: {
        organizationId: ctx.orgId,
        status: { in: ["ACTIVE", "ON_LEAVE"] },
        ...(ctx.role === "SUPERVISOR" ? { currentBeat: { supervisorId: ctx.userId } } : {}),
      },
      include: { category: true, currentBeat: true },
      orderBy: { employeeNumber: "asc" },
    }),
    db.leaveRequest.findMany({
      where: { organizationId: ctx.orgId, status: { in: ["PENDING", "APPROVED"] }, unpaid: false },
      select: { employeeId: true, cycleStart: true, status: true, workingDays: true },
    }),
  ]);
  return {
    policy,
    rows: employees.map((e) => ({
      employee: e,
      balance: computeBalance(
        e,
        policy,
        requests.filter((r) => r.employeeId === e.id),
        today,
      ),
    })),
  };
}

export async function pendingLeaveCount(ctx: Ctx) {
  if (!can(ctx.role, "leave.approve")) return 0;
  return db.leaveRequest.count({
    where: { ...scope(ctx), status: "PENDING", NOT: { employeeId: ctx.employeeId ?? "__none__" } },
  });
}

// ───────────────────────────── Apply ─────────────────────────────

export const applySchema = z.object({
  employeeId: z.string().optional(),
  startDate: z.string().min(10, "Start date is required"),
  endDate: z.string().min(10, "End date is required"),
  reason: z.string().max(500).optional(),
  /** Unpaid leave: needs the company policy to allow it, needs no annual entitlement, and its working days are not paid days. */
  unpaid: z.preprocess((v) => v === true || v === "true" || v === "on", z.boolean()).default(false),
});

/**
 * Employees apply for their own leave as soon as an entitlement is due. HR may apply on an
 * employee's behalf. The request waits for supervisor approval; its days are reserved meanwhile.
 */
export async function applyForLeave(ctx: Ctx, raw: z.input<typeof applySchema>) {
  const v = applySchema.parse(raw);
  const employeeId = v.employeeId ?? ctx.employeeId;
  if (!employeeId) throw new BusinessError("Your user account is not linked to an employee record.");
  if (employeeId === ctx.employeeId) assertCan(ctx, "leave.apply");
  else assertCan(ctx, "leave.manage");

  const emp = await db.employee.findFirst({ where: { id: employeeId, organizationId: ctx.orgId } });
  if (!emp) throw new BusinessError("Employee not found.");
  if (NOT_ON_LEAVE.includes(emp.status))
    throw new BusinessError(`${emp.employeeNumber} is ${emp.status.toLowerCase()} and cannot take leave.`);

  const start = d(v.startDate);
  const end = d(v.endDate);
  const today = todayUtc();
  if (end < start) throw new BusinessError("The end date cannot be before the start date.");
  if (start < today) throw new BusinessError("Leave cannot start in the past.");

  return db.$transaction(async (tx) => {
    if (v.unpaid) {
      // UNPAID leave: allowed only if the company has switched it on; it needs no annual entitlement and is not charged to it (its working days are simply not paid days in the pay run)
      const policy = await getLeavePolicy(ctx.orgId, tx);
      if (!policy.unpaidLeaveEnabled) throw new BusinessError("Unpaid leave is not switched on for this company: HR can switch it on in the leave policy.");
      const days = workingDatesBetween(start, end, policy.workingDaysPerWeek).length;
      if (!days) throw new BusinessError("The selected dates contain no working days.");
      const clash = await tx.leaveRequest.findFirst({ where: { organizationId: ctx.orgId, employeeId: emp.id, status: { in: ["PENDING", "APPROVED"] }, startDate: { lte: end }, endDate: { gte: start } } });
      if (clash) throw new BusinessError(`These dates overlap an existing ${clash.status.toLowerCase()} leave request (${fmtDate(clash.startDate)} – ${fmtDate(clash.endDate)}).`);
      const unpaidReq = await tx.leaveRequest.create({
        data: { organizationId: ctx.orgId, employeeId: emp.id, cycleStart: start, cycleEnd: end, startDate: start, endDate: end, workingDays: days, unpaid: true, reason: v.reason?.trim() || null, requestedBy: ctx.name, requestedByUserId: ctx.userId },
      });
      await logAudit(ctx, { action: "LEAVE_REQUEST", entity: "LeaveRequest", entityId: unpaidReq.id, newValue: { employee: emp.employeeNumber, from: iso(start), to: iso(end), workingDays: days, unpaid: true } }, tx);
      return unpaidReq;
    }
    const { policy, balance } = await balanceFor(tx, ctx.orgId, emp, today);
    if (!balance.cycle)
      throw new BusinessError(
        `Annual leave is not yet due — it falls due on ${fmtDate(balance.nextDueDate)} (after ${policy.eligibilityMonths} months' service).`,
      );
    if (start > balance.cycle.end)
      throw new BusinessError(
        `Leave must start within the current leave year, which ends on ${fmtDate(balance.cycle.end)}.`,
      );
    const days = workingDatesBetween(start, end, policy.workingDaysPerWeek).length;
    if (!days) throw new BusinessError("The selected dates contain no working days.");
    if (days > balance.remaining)
      throw new BusinessError(
        `This request needs ${days} working day(s) but only ${balance.remaining} of ${balance.entitled} remain for this leave year.`,
      );
    const clash = await tx.leaveRequest.findFirst({
      where: {
        organizationId: ctx.orgId,
        employeeId: emp.id,
        status: { in: ["PENDING", "APPROVED"] },
        startDate: { lte: end },
        endDate: { gte: start },
      },
    });
    if (clash)
      throw new BusinessError(
        `These dates overlap an existing ${clash.status.toLowerCase()} leave request (${fmtDate(clash.startDate)} – ${fmtDate(clash.endDate)}).`,
      );
    const req = await tx.leaveRequest.create({
      data: {
        organizationId: ctx.orgId,
        employeeId: emp.id,
        cycleStart: balance.cycle.start,
        cycleEnd: balance.cycle.end,
        startDate: start,
        endDate: end,
        workingDays: days,
        reason: v.reason?.trim() || null,
        requestedBy: ctx.name,
        requestedByUserId: ctx.userId,
      },
    });
    await logAudit(
      ctx,
      {
        action: "LEAVE_REQUEST",
        entity: "LeaveRequest",
        entityId: req.id,
        newValue: { employee: emp.employeeNumber, from: iso(start), to: iso(end), workingDays: days },
      },
      tx,
    );
    return req;
  });
}

// ───────────────────────────── Decide ─────────────────────────────

/*
 * DECIDING INSTEAD OF THE SUPERVISOR (docs/plans/admin-approvals-steps-2-5.md, step 5; leave only). A request for a guard on a supervised site is that supervisor's to decide. A company
 * administrator may decide it instead, but only with a reason, and the audit entry then says whose decision it was, who entered it and what changed. It is not an override when the
 * administrator or the supervisor entered the request (the person-who-entered rules apply as before), nor when the site has nobody who could decide it.
 */
const OVERRIDE_REASON_MIN = 20;

type Decidable = { id: string; employeeId: string; requestedBy: string | null; requestedByUserId: string | null };

/** For each request the signed-in administrator would be deciding in a supervisor's place: the supervisor's name. */
export async function leaveOverrides(ctx: Ctx, requests: Decidable[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if ((ctx.role !== "COMPANY_ADMIN" && ctx.role !== "SUPER_ADMIN") || !requests.length) return out;
  const people = await db.employee.findMany({
    where: { organizationId: ctx.orgId, id: { in: requests.map((r) => r.employeeId) } },
    select: { id: true, currentBeat: { select: { supervisorId: true } } },
  });
  const siteOf = new Map(people.map((p) => [p.id, p.currentBeat?.supervisorId ?? null]));
  const supervisors = await db.user.findMany({
    where: { organizationId: ctx.orgId, active: true, id: { in: [...new Set([...siteOf.values()].filter((v): v is string => !!v))], not: ctx.userId } },
    select: { id: true, name: true, role: true, employeeId: true },
  });
  for (const r of requests) {
    const s = supervisors.find((x) => x.id === siteOf.get(r.employeeId));
    if (!s || s.employeeId === r.employeeId || !can(s.role, "leave.approve")) continue;
    if (enteredBy(ctx, r.requestedByUserId, r.requestedBy) || r.requestedByUserId === s.id) continue;
    out.set(r.id, s.name);
  }
  return out;
}

async function loadRequest(ctx: Ctx, id: string) {
  const req = await db.leaveRequest.findFirst({
    where: { id, organizationId: ctx.orgId },
    include: { employee: { include: { currentBeat: true } } },
  });
  if (!req) throw new BusinessError("Leave request not found.");
  return req;
}

/** A supervisor may only decide leave for guards on beats they supervise — never their own. */
function assertCanDecide(ctx: Ctx, req: Awaited<ReturnType<typeof loadRequest>>) {
  assertCan(ctx, "leave.approve");
  if (req.employeeId === ctx.employeeId)
    throw new BusinessError("You cannot approve or reject your own leave.");
  if (ctx.role === "SUPERVISOR" && req.employee.currentBeat?.supervisorId !== ctx.userId)
    throw new BusinessError(`${req.employee.employeeNumber} is not on a beat you supervise.`);
}

const marker = (id: string) => `Annual leave (request ${id})`;

/**
 * Leave entered for somebody else is approved by a different person. Who else could: a holder of both leave rights (HR and company administrators), or the guard's own supervisor, who
 * may decide this one request without holding the right to manage leave.
 */
async function assertMayApproveLeave(ctx: Ctx, req: Awaited<ReturnType<typeof loadRequest>>, reason: string | undefined) {
  const supervisorId = req.employee.currentBeat?.supervisorId;
  const user =
    supervisorId && supervisorId !== ctx.userId
      ? await db.user.findFirst({ where: { id: supervisorId, organizationId: ctx.orgId, active: true }, select: { role: true, employeeId: true } })
      : null;
  const supervisor = user && user.employeeId !== req.employeeId && can(user.role, "leave.approve") ? 1 : 0;
  return assertMayApproveEntry(ctx, { makerUserId: req.requestedByUserId, makerName: req.requestedBy, permission: ["leave.approve", "leave.manage"], reason, did: "entered this leave", extraHolders: supervisor });
}

export async function decideLeave(ctx: Ctx, id: string, decision: "APPROVED" | "REJECTED", note?: string, opts: { reason?: string } = {}) {
  const req = await loadRequest(ctx, id);
  assertCanDecide(ctx, req);
  if (req.status !== "PENDING")
    throw new BusinessError(`This request is already ${req.status.toLowerCase()}.`);
  if (decision === "REJECTED" && (!note || note.trim().length < 3))
    throw new BusinessError("Give a reason when rejecting leave.");
  const insteadOf = (await leaveOverrides(ctx, [req])).get(req.id);
  const why = (opts.reason ?? note)?.trim() ?? "";
  if (insteadOf && why.length < OVERRIDE_REASON_MIN)
    throw new BusinessError(`${insteadOf} supervises this site, so this decision is theirs. To decide it instead, give a reason of at least ${OVERRIDE_REASON_MIN} characters.`);
  // rejecting what you entered is allowed; approving it is not, while somebody else could
  const second = decision === "APPROVED" ? await assertMayApproveLeave(ctx, req, opts.reason) : null;

  return db.$transaction(async (tx) => {
    let marked = 0;
    const skipped: string[] = [];
    const attendance = await approvalSettings(tx, ctx.orgId);
    const guard = await attendanceGuard(tx, ctx.orgId); // leave days are attendance days: a locked client-month refuses them (D7 slice 2)
    if (decision === "APPROVED") {
      const policy = await getLeavePolicy(ctx.orgId, tx);
      const beats = new Map<string, { id: string; clientId: string; contractId: string } | null>();
      for (const date of workingDatesBetween(req.startDate, req.endDate, policy.workingDaysPerWeek)) {
        await assertPeriodEditable(tx, ctx.orgId, date);
        if (req.unpaid) continue; // unpaid leave writes no work-register days: the pay run leaves its working days out of the paid days
        const dep = await deploymentOn(tx, ctx.orgId, req.employeeId, date);
        const beatId = dep?.beatId ?? req.employee.currentBeatId;
        if (!beatId) {
          skipped.push(`${iso(date)} (no assignment)`);
          continue;
        }
        if (!beats.has(beatId))
          beats.set(beatId, await tx.beat.findFirst({ where: { id: beatId, organizationId: ctx.orgId } }));
        const beat = beats.get(beatId);
        if (!beat) continue;
        const existing = await tx.workRegister.findUnique({
          where: {
            organizationId_employeeId_date: { organizationId: ctx.orgId, employeeId: req.employeeId, date },
          },
        });
        if (existing && ["PRESENT", "LATE"].includes(existing.attendanceStatus)) {
          skipped.push(`${iso(date)} (already recorded as worked)`);
          continue;
        }
        guard([beat.clientId, existing?.clientId], date);
        // Approved leave has been approved already, so its days never wait for attendance approval (when the company requires it, they count as approved at once).
        const autoApprove = startStatus(attendance, iso(date)) === "WAITING";
        const data = {
          clientId: beat.clientId,
          contractId: beat.contractId,
          beatId: beat.id,
          categoryId: dep?.categoryId ?? req.employee.categoryId,
          shift: "FULL" as const,
          attendanceStatus: "LEAVE" as const,
          hoursWorked: 0,
          overtimeHours: 0,
          supervisor: ctx.name,
          remarks: marker(req.id),
          source: "SYSTEM" as const,
          locationMismatch: false,
          mismatchResolved: false,
          recordedBy: ctx.name,
          recordedByUserId: ctx.userId,
          approvalStatus: autoApprove ? ("APPROVED" as const) : ("NOT_REQUIRED" as const),
          approvedAt: autoApprove ? new Date() : null,
          approvedBy: autoApprove ? LEAVE_APPROVER : null,
          approvedByUserId: null,
        };
        if (existing) {
          const updated = await tx.workRegister.update({ where: { id: existing.id }, data });
          await writeRevisions(tx, ctx, [{ workRegisterId: existing.id, employeeId: req.employeeId, date, kind: "CORRECTION", reason: `Approved leave (request ${req.id})`, before: snapshot(existing), after: snapshot(updated) }]); // the day as it was recorded is kept
        } else
          await tx.workRegister.create({
            data: { organizationId: ctx.orgId, employeeId: req.employeeId, date, ...data },
          });
        marked++;
      }
    }
    const updated = await tx.leaveRequest.update({
      where: { id },
      data: {
        status: decision,
        decidedBy: ctx.name,
        decidedById: ctx.userId,
        ...second,
        decidedAt: new Date(),
        decisionNote: note?.trim() || (insteadOf ? why : null),
      },
    });
    await logAudit(
      ctx,
      {
        action: decision === "APPROVED" ? "LEAVE_APPROVED" : "LEAVE_REJECTED",
        entity: "LeaveRequest",
        entityId: id,
        newValue: {
          employee: req.employee.employeeNumber,
          from: iso(req.startDate),
          to: iso(req.endDate),
          workingDays: req.workingDays,
          workRegisterDaysMarked: marked,
          ...(second ? { approvedSingleHolder: second.approvedSingleHolder } : {}),
          ...(insteadOf ? { override: true, assignedApprover: insteadOf, initiator: req.requestedBy, statusBefore: req.status, statusAfter: decision } : {}),
        },
        reason: insteadOf ? why : (note ?? null),
      },
      tx,
    );
    return { request: updated, marked, skipped };
  });
}

// ───────────────────────────── A notice for staff paid by the hour ─────────────────────────────

/**
 * H14 piece 0 (docs/plans/hourly-payroll-h14-build-plan.md): annual leave on days a person is paid by the hour is not paid (hourly pay is for approved hours only), and nothing said so. This gives the notice to show
 * when such leave is asked for or approved, or null when none of the days is one on which the person is paid by the hour (a person paid monthly gets null). Read for the caller's company only; another company's
 * person is not found. It changes nothing.
 */
export async function leaveNotPaidNotice(ctx: Ctx, employeeId: string, startDate: string | Date, endDate: string | Date): Promise<string | null> {
  const start = typeof startDate === "string" ? d(startDate) : startDate;
  const end = typeof endDate === "string" ? d(endDate) : endDate;
  const emp = await db.employee.findFirst({ where: { id: employeeId, organizationId: ctx.orgId }, select: { id: true } });
  if (!emp) return null;
  const [policy, comp, rule] = await Promise.all([
    getLeavePolicy(ctx.orgId),
    db.employeeCompensationType.findMany({ where: { organizationId: ctx.orgId, employeeId, status: "APPROVED", effectiveFrom: { lte: end } }, select: { type: true, effectiveFrom: true, status: true, createdAt: true, id: true } }),
    payrollRuleFor(db, ctx.orgId, start).catch(() => null), // the leave percentage in force on the first day, when there is a payroll rule
  ]);
  return hourlyLeaveNotice(hourlyLeaveDates(comp, [{ startDate: start, endDate: end }], policy.workingDaysPerWeek, { from: start, to: end }), rule?.hourlyLeavePct);
}

// ───────────────────────────── Cancel ─────────────────────────────

export async function cancelLeave(ctx: Ctx, id: string) {
  const req = await loadRequest(ctx, id);
  const own = req.employeeId === ctx.employeeId;
  if (!own && !can(ctx.role, "leave.manage")) {
    // A supervisor may cancel leave for their own guards.
    assertCanDecide(ctx, req);
  }
  if (!["PENDING", "APPROVED"].includes(req.status))
    throw new BusinessError(`A ${req.status.toLowerCase()} request cannot be cancelled.`);
  if (req.status === "APPROVED" && req.startDate <= todayUtc())
    throw new BusinessError("Leave that has already started cannot be cancelled — ask HR to adjust it.");

  return db.$transaction(async (tx) => {
    if (req.status === "APPROVED" && req.unpaid) {
      const policy = await getLeavePolicy(ctx.orgId, tx);
      for (const date of workingDatesBetween(req.startDate, req.endDate, policy.workingDaysPerWeek)) await assertPeriodEditable(tx, ctx.orgId, date);
    }
    if (req.status === "APPROVED") {
      const rows = await tx.workRegister.findMany({
        where: {
          organizationId: ctx.orgId,
          employeeId: req.employeeId,
          date: { gte: req.startDate, lte: req.endDate },
          attendanceStatus: "LEAVE",
          source: "SYSTEM",
          remarks: marker(req.id),
        },
      });
      const guard = await attendanceGuard(tx, ctx.orgId);
      for (const r of rows) {
        await assertPeriodEditable(tx, ctx.orgId, r.date);
        guard([r.clientId], r.date); // taking leave days away changes what the client is billed
      }
      if (rows.length) await tx.workRegister.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    }
    const updated = await tx.leaveRequest.update({ where: { id }, data: { status: "CANCELLED" } });
    await logAudit(
      ctx,
      {
        action: "LEAVE_CANCELLED",
        entity: "LeaveRequest",
        entityId: id,
        oldValue: { status: req.status },
        newValue: { employee: req.employee.employeeNumber, from: iso(req.startDate), to: iso(req.endDate) },
      },
      tx,
    );
    return updated;
  });
}
