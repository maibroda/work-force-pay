import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { can, type Role } from "@/lib/auth/permissions";

import { createEmployee } from "@/server/services/employees";
import { recordOfferResponse } from "@/server/services/recruitment";
import { addRecruitmentCost, listRecruitmentCosts, recruitmentReport, voidRecruitmentCost } from "@/server/services/recruitment-analytics";
import { listMetricTargets, setMetricTarget } from "@/server/services/metric-targets";
import { todayUtc } from "@/server/services/hr-policy";
import { isolatedOrg, uid } from "../helpers";

/**
 * HR analytics, PIECE A4 (the founder's choices of 2026-12-03): recruitment. Time to fill (requisition approved to offer accepted), time to hire (candidate applied to offer accepted), cost per
 * hire (the month's recorded cash costs over the month's hires), offer acceptance rate, the funnel, ageing, targets; the 'accepted on' day on an offer; and cost lines entered by HR against a
 * requisition. Read-only report needing analytics.view. "Today" is fixed at 2026-10-20 so every figure is exact. All people and amounts are invented.
 *
 * The month is October 2026 (previous: September).
 *   R1 (approved 1 Aug, three positions): c1 accepted 10 Sep, hired from 1 Oct; c2 accepted 8 Oct, hired from 15 Oct; c3 declined 12 Oct.
 *   R2 (approved 15 Sep, target start 1 Oct, still open): c4 applied; c5 rejected; c6 accepted 14 Oct (an old record: only the day it was recorded); c7 at interview.
 *   R3 (approved 1 Jul, still open): c8 in screening. R4 is still waiting for approval.
 */
const TODAY = "2026-10-20";
const day = (s: string) => new Date(`${s}T00:00:00Z`);
let seq = 0;

async function world() {
  const t = await isolatedOrg();
  const hr = t.ctx("HR_ADMIN");
  const analyst = t.ctx("COMPANY_ADMIN");

  const req = (title: string, approvedAt: string | null, over: Record<string, unknown> = {}) =>
    db.jobRequisition.create({
      data: {
        organizationId: t.org.id, requisitionNumber: `REQ-T-${++seq}-${uid()}`, title, categoryId: t.guardId, justification: "Test", requestedBy: "test", requestedById: "test",
        status: approvedAt ? "APPROVED" : "PENDING_APPROVAL", approvedAt: approvedAt ? day(approvedAt) : null, headcount: 1, ...over,
      } as never,
    });
  const cand = (requisitionId: string, applied: string, source: string, stage: string, changed: string | null = null) =>
    db.candidate.create({
      data: {
        organizationId: t.org.id, candidateNumber: `CN-T-${++seq}-${uid()}`, requisitionId, firstName: `Cand${seq}`, lastName: "Zzperson", source, stage,
        createdAt: day(applied), stageChangedAt: day(changed ?? applied), createdBy: "test",
      } as never,
    });
  const interview = (candidateId: string) => db.interview.create({ data: { organizationId: t.org.id, candidateId, scheduledAt: day("2026-09-30"), interviewer: "Panel", createdBy: "test" } });
  const offer = (candidateId: string, sentAt: string, status: string, over: Record<string, unknown> = {}) =>
    db.jobOffer.create({
      data: {
        organizationId: t.org.id, offerNumber: `OFF-T-${++seq}-${uid()}`, candidateId, jobTitle: "Role", monthlyGross: 100000, startDate: day("2026-12-01"), validUntil: day("2030-01-01"),
        status, createdBy: "test", createdById: "test", sentAt: day(sentAt), ...over,
      } as never,
    });
  const hired = async (candidateId: string, name: string, start: string) => {
    const e = await createEmployee(hr, { firstName: name, lastName: "Zzperson", employmentDate: start, categoryId: t.guardId } as never);
    await db.candidate.update({ where: { id: candidateId }, data: { stage: "HIRED", employeeId: e.id } });
  };

  const r1 = await req("Guard", "2026-08-01", { headcount: 3, targetStartDate: day("2026-12-01") });
  const r2 = await req("Cleaner", "2026-09-15", { targetStartDate: day("2026-10-01") });
  const r3 = await req("Driver", "2026-07-01", { headcount: 2 });
  await req("Clerk", null);

  const c1 = await cand(r1.id, "2026-08-10", "REFERRAL", "OFFER");
  await interview(c1.id);
  await offer(c1.id, "2026-09-01", "ACCEPTED", { acceptedOn: day("2026-09-10"), respondedAt: day("2026-09-10") });
  await hired(c1.id, "Hire1", "2026-10-01");
  const c2 = await cand(r1.id, "2026-08-20", "JOB_BOARD", "OFFER");
  await interview(c2.id);
  await offer(c2.id, "2026-10-01", "ACCEPTED", { acceptedOn: day("2026-10-08"), respondedAt: day("2026-10-08") });
  await hired(c2.id, "Hire2", "2026-10-15");
  const c3 = await cand(r1.id, "2026-09-05", "JOB_BOARD", "WITHDRAWN");
  await interview(c3.id);
  await offer(c3.id, "2026-10-02", "DECLINED", { respondedAt: new Date("2026-10-12T10:00:00Z"), declineReason: "Not used" });
  await cand(r2.id, "2026-10-03", "AGENCY", "APPLIED");
  await cand(r2.id, "2026-10-05", "WALK_IN", "REJECTED");
  const c6 = await cand(r2.id, "2026-09-20", "SOCIAL_MEDIA", "OFFER", "2026-10-10");
  await interview(c6.id);
  await offer(c6.id, "2026-10-10", "ACCEPTED", { acceptedOn: null, respondedAt: new Date("2026-10-14T09:00:00Z") }); // an old record: no 'accepted on' day
  const c7 = await cand(r2.id, "2026-10-12", "REFERRAL", "INTERVIEW", "2026-10-12");
  await interview(c7.id);
  await cand(r3.id, "2026-08-20", "AGENCY", "SCREENING");

  // cost lines through the real service
  await addRecruitmentCost(hr, { requisitionId: r1.id, category: "AGENCY_FEE", amount: "150000.50", incurredOn: "2026-10-03" });
  await addRecruitmentCost(hr, { requisitionId: r1.id, category: "JOB_ADVERT", amount: "25000.25", incurredOn: "2026-10-05" });
  await addRecruitmentCost(hr, { requisitionId: r1.id, category: "JOB_ADVERT", amount: "20000.00", incurredOn: "2026-09-12" });
  await addRecruitmentCost(hr, { requisitionId: r2.id, category: "VETTING_CHECK", amount: "4000.00", incurredOn: "2026-10-06" });
  const wrong = await addRecruitmentCost(hr, { requisitionId: r2.id, category: "OTHER", amount: "999999.00", incurredOn: "2026-10-07" });
  await voidRecruitmentCost(hr, wrong.id, "Entered against the wrong requisition");
  return { t, hr, analyst, r1, r2 };
}

type Report = Awaited<ReturnType<typeof recruitmentReport>>;
const card = (r: Report, id: string) => r.cards.find((c) => c.id === id)!;
const codes = (r: Report) => r.quality.map((q) => q.code);

describe("who may open the report", () => {
  it("needs analytics.view, exactly as the other analytics pages do: every role without it is refused", async () => {
    const t = await isolatedOrg();
    const roles: Role[] = ["SUPER_ADMIN", "COMPANY_ADMIN", "HR_ADMIN", "HR_OFFICER", "OPERATIONS", "PAYROLL_ADMIN", "FINANCE", "AUDITOR", "SUPERVISOR", "EMPLOYEE", "CLIENT_APPROVER", "CLIENT_HR", "SALES_REP"];
    for (const r of roles) {
      if (can(r, "analytics.view")) await expect(recruitmentReport(t.ctx(r), "2026-10", TODAY), r).resolves.toBeTruthy();
      else await expect(recruitmentReport(t.ctx(r), "2026-10", TODAY), r).rejects.toThrow(/permission/);
    }
  });

  it("refuses a month that is not a real one", async () => {
    const t = await isolatedOrg();
    await expect(recruitmentReport(t.ctx("COMPANY_ADMIN"), "2026-13", TODAY)).rejects.toThrow(/month/i);
  });
});

describe("time to fill and time to hire", () => {
  it("measure to the day the offer was accepted: requisition approved to accepted, and applied to accepted, for the offers accepted in the month", async () => {
    const w = await world();
    const r = await recruitmentReport(w.analyst, "2026-10", TODAY);
    const fill = card(r, "time-to-fill");
    // c2: 1 Aug to 8 Oct = 68 days; c6: 15 Sep to 14 Oct = 29 days (the day its answer was recorded)
    expect(fill.value).toBe(48.5);
    expect(fill.previous).toBe(40); // c1: 1 Aug to 10 Sep
    expect(fill.change).toBe(8.5);
    expect(fill.status).toBe("WORSE"); // lower is better
    expect(Object.fromEntries(fill.details.map((x) => [x.label, x.value]))).toMatchObject({ "Offers accepted": "2", Median: "48.5 days" });
    const hire = card(r, "time-to-hire");
    // c2: 20 Aug to 8 Oct = 49; c6: 20 Sep to 14 Oct = 24
    expect(hire.value).toBe(36.5);
    expect(hire.previous).toBe(31); // c1: 10 Aug to 10 Sep
    expect(fill.trend).toHaveLength(6);
    expect(fill.trend.at(-1)).toEqual({ month: "2026-10", value: 48.5 });
    expect(fill.trend.find((x) => x.month === "2026-09")!.value).toBe(40);
    expect(fill.trend.find((x) => x.month === "2026-05")!.value).toBeNull();
  });

  it("flags an offer accepted before the 'accepted on' day existed: it uses the day the answer was recorded", async () => {
    const w = await world();
    const r = await recruitmentReport(w.analyst, "2026-10", TODAY);
    expect(codes(r)).toContain("LEGACY_ACCEPTED_DATE");
    expect(r.quality.find((q) => q.code === "LEGACY_ACCEPTED_DATE")!.message).toMatch(/\b1\b/);
  });

  it("shows no number, and says why, for a month in which no offer was accepted", async () => {
    const w = await world();
    const c = card(await recruitmentReport(w.analyst, "2026-08", TODAY), "time-to-fill");
    expect(c.value).toBeNull();
    expect(c.notAvailable).toMatch(/no offer was accepted/i);
    expect(c.status).toBe("UNKNOWN");
  });

  it("leaves out a duration that comes out negative (dates out of order) and flags it, rather than showing a nonsense figure", async () => {
    const t = await isolatedOrg();
    const r = await db.jobRequisition.create({
      data: { organizationId: t.org.id, requisitionNumber: `REQ-T-${uid()}`, title: "Odd", categoryId: t.guardId, justification: "Test", requestedBy: "t", requestedById: "t", status: "APPROVED", approvedAt: day("2026-10-10"), headcount: 1 } as never,
    });
    const c = await db.candidate.create({ data: { organizationId: t.org.id, candidateNumber: `CN-T-${uid()}`, requisitionId: r.id, firstName: "A", lastName: "Zzperson", stage: "OFFER", createdAt: day("2026-10-01"), createdBy: "t" } as never });
    await db.jobOffer.create({
      data: { organizationId: t.org.id, offerNumber: `OFF-T-${uid()}`, candidateId: c.id, jobTitle: "Role", monthlyGross: 1, startDate: day("2026-12-01"), validUntil: day("2030-01-01"), status: "ACCEPTED", createdBy: "t", createdById: "t", sentAt: day("2026-10-02"), acceptedOn: day("2026-10-05") } as never,
    });
    const rep = await recruitmentReport(t.ctx("COMPANY_ADMIN"), "2026-10", TODAY);
    expect(card(rep, "time-to-fill").value).toBeNull(); // 10 Oct to 5 Oct is -5 days
    expect(card(rep, "time-to-hire").value).toBe(4); // 1 Oct to 5 Oct
    expect(codes(rep)).toContain("NEGATIVE_DURATION");
  });
});

describe("offer acceptance rate", () => {
  it("is accepted over accepted plus declined for the answers given in the month", async () => {
    const w = await world();
    const r = await recruitmentReport(w.analyst, "2026-10", TODAY);
    const c = card(r, "offer-acceptance-rate");
    expect(c.value).toBe(66.7); // c2 and c6 accepted, c3 declined
    expect(c.previous).toBe(100); // September: c1 accepted, nobody declined
    expect(c.change).toBe(-33.3);
    expect(c.status).toBe("WORSE"); // higher is better
    expect(Object.fromEntries(c.details.map((x) => [x.label, x.value]))).toMatchObject({ Accepted: "2", Declined: "1" });
  });

  it("shows no number for a month in which no offer was answered", async () => {
    const w = await world();
    expect(card(await recruitmentReport(w.analyst, "2026-07", TODAY), "offer-acceptance-rate").value).toBeNull();
  });
});

describe("cost per hire", () => {
  it("is the month's recorded costs over the month's hires, in whole kobo, rounded half up once; a voided line and another month's cost are not counted", async () => {
    const w = await world();
    const c = card(await recruitmentReport(w.analyst, "2026-10", TODAY), "cost-per-hire");
    // 150,000.50 + 25,000.25 + 4,000.00 = 179,000.75 over the two people who start in October: 89,500.375 -> 89,500.38
    expect(c.value).toBe(89500.38);
    const labels = Object.fromEntries(c.details.map((x) => [x.label, x.value]));
    expect(labels["Hires starting in the month"]).toBe("2");
    expect(labels["Recruitment cost recorded"]).toContain("179,000.75");
  });

  it("shows no number for a month with cost but no hire, and none for a month with no cost recorded, never a zero", async () => {
    const w = await world();
    const sep = card(await recruitmentReport(w.analyst, "2026-09", TODAY), "cost-per-hire");
    expect(sep.value).toBeNull(); // 20,000.00 recorded, nobody started in September
    expect(sep.notAvailable).toMatch(/no one started|no hire/i);
    const aug = card(await recruitmentReport(w.analyst, "2026-08", TODAY), "cost-per-hire");
    expect(aug.value).toBeNull();
    expect(aug.notAvailable).toMatch(/no recruitment cost/i);
  });
});

describe("the funnel, the sources and the ageing", () => {
  it("counts the candidates who applied in the six months to the month chosen at the furthest step their records show, never more at a later step", async () => {
    const w = await world();
    const r = await recruitmentReport(w.analyst, "2026-10", TODAY);
    expect(r.funnel.stages.map((s) => [s.key, s.count])).toEqual([["applied", 8], ["interviewed", 5], ["offered", 4], ["accepted", 3], ["hired", 2]]);
    expect(r.funnel.inPipeline).toBe(4); // c4, c6, c7 and c8; not the withdrawn, the rejected or the hired
  });

  it("gives applicants and hires by source, as counts", async () => {
    const w = await world();
    const r = await recruitmentReport(w.analyst, "2026-10", TODAY);
    expect(Object.fromEntries(r.bySource.map((s) => [s.source, [s.applied, s.hired]]))).toEqual({
      AGENCY: [2, 0], JOB_BOARD: [2, 1], REFERRAL: [2, 1], SOCIAL_MEDIA: [1, 0], WALK_IN: [1, 0],
    });
  });

  it("ages the open requisitions from the day they were approved, counts the ones past their target start date, and ages the candidates still in the pipeline from their last change", async () => {
    const w = await world();
    const r = await recruitmentReport(w.analyst, "2026-10", TODAY);
    // approved and still open on 20 Oct: R1 80 days, R2 35 days, R3 111 days; the one waiting for approval is not open
    expect(r.ageing.requisitions.open).toBe(3);
    expect(Object.fromEntries(r.ageing.requisitions.bands.map((b) => [b.band, b.count]))).toEqual({ "0 to 30 days": 0, "31 to 60 days": 1, "61 to 90 days": 1, "Over 90 days": 1 });
    expect(r.ageing.requisitions.pastTargetStart).toBe(1); // R2: target start 1 Oct
    // candidates in the pipeline: c4 17 days, c6 10, c7 8, c8 61
    expect(Object.fromEntries(r.ageing.candidates.bands.map((b) => [b.band, b.count]))).toEqual({ "0 to 30 days": 3, "31 to 60 days": 0, "61 to 90 days": 1, "Over 90 days": 0 });
  });
});

describe("targets", () => {
  it("compare each figure with the target in force on the last day of the month, saying only 'meets' or 'misses'", async () => {
    const w = await world();
    await setMetricTarget(w.hr, { metricId: "time-to-fill", value: "45", effectiveFrom: "2026-01-01" });
    await setMetricTarget(w.hr, { metricId: "time-to-fill", value: "60", effectiveFrom: "2026-11-01" });
    await setMetricTarget(w.hr, { metricId: "cost-per-hire", value: "100000.00", effectiveFrom: "2026-01-01" });
    await setMetricTarget(w.hr, { metricId: "offer-acceptance-rate", value: "75", effectiveFrom: "2026-01-01" });
    const r = await recruitmentReport(w.analyst, "2026-10", TODAY);
    expect(card(r, "time-to-fill")).toMatchObject({ target: 45, targetStatus: "MISSES" }); // 48.5 over 45 (the 60-day target starts in November)
    expect(card(r, "cost-per-hire")).toMatchObject({ target: 100000, targetStatus: "MEETS" });
    expect(card(r, "offer-acceptance-rate")).toMatchObject({ target: 75, targetStatus: "MISSES" });
    expect(card(r, "time-to-hire")).toMatchObject({ target: null, targetStatus: "NO_TARGET" });
    const nov = await recruitmentReport(w.analyst, "2026-11", "2026-12-03");
    expect(card(nov, "time-to-fill")).toMatchObject({ target: 60, value: null, targetStatus: "UNKNOWN" });
  });

  it("only HR administrators and the company administrators may set one; everyone else is refused", async () => {
    const t = await isolatedOrg();
    const roles: Role[] = ["SUPER_ADMIN", "COMPANY_ADMIN", "HR_ADMIN", "HR_OFFICER", "OPERATIONS", "PAYROLL_ADMIN", "FINANCE", "AUDITOR", "SUPERVISOR", "EMPLOYEE", "CLIENT_APPROVER", "CLIENT_HR", "SALES_REP"];
    let day0 = 1;
    for (const r of roles) {
      const input = { metricId: "time-to-fill", value: "40", effectiveFrom: `2026-0${(day0++ % 9) + 1}-01` };
      if (can(r, "metric.target.manage")) await expect(setMetricTarget(t.ctx(r), input), r).resolves.toBeTruthy();
      else await expect(setMetricTarget(t.ctx(r), input), r).rejects.toThrow(/permission/);
    }
    expect(can("HR_ADMIN", "metric.target.manage")).toBe(true);
    expect(can("COMPANY_ADMIN", "metric.target.manage")).toBe(true);
    for (const r of ["AUDITOR", "FINANCE", "OPERATIONS", "PAYROLL_ADMIN", "EMPLOYEE"] as Role[]) expect(can(r, "metric.target.manage"), r).toBe(false);
  });

  it("keeps every target as history, newest first, refuses two on the same day, an unknown metric, a value that is not above zero, a percentage over 100, and records who set it", async () => {
    const t = await isolatedOrg();
    const hr = t.ctx("HR_ADMIN");
    await setMetricTarget(hr, { metricId: "time-to-fill", value: "45", effectiveFrom: "2026-01-01" });
    await setMetricTarget(hr, { metricId: "time-to-fill", value: "60", effectiveFrom: "2026-11-01", note: "Peak season" });
    await expect(setMetricTarget(hr, { metricId: "time-to-fill", value: "50", effectiveFrom: "2026-11-01" })).rejects.toThrow(/already/i);
    await expect(setMetricTarget(hr, { metricId: "no-such-metric", value: "5", effectiveFrom: "2026-01-01" })).rejects.toThrow(/metric/i);
    await expect(setMetricTarget(hr, { metricId: "time-to-fill", value: "0", effectiveFrom: "2026-02-01" })).rejects.toThrow(/above zero|greater/i);
    await expect(setMetricTarget(hr, { metricId: "offer-acceptance-rate", value: "101", effectiveFrom: "2026-02-01" })).rejects.toThrow(/100/);
    await expect(setMetricTarget(hr, { metricId: "cost-per-hire", value: "10.005", effectiveFrom: "2026-02-01" })).rejects.toThrow(/decimal|kobo/i);
    const h = await listMetricTargets(t.ctx("COMPANY_ADMIN"));
    const fill = h.filter((x) => x.metricId === "time-to-fill");
    expect(fill.map((x) => [x.effectiveFrom, x.value])).toEqual([["2026-11-01", 60], ["2026-01-01", 45]]);
    expect(fill[0].setBy).toBe(hr.name);
    const log = await db.auditLog.findMany({ where: { organizationId: t.org.id, action: "METRIC_TARGET_SET" } });
    expect(log).toHaveLength(2);
    expect(JSON.stringify(log.map((l) => l.newValue))).not.toMatch(/Peak season/); // the note is words, kept on the target, not in the log
  });

  it("one company's targets are never another's", async () => {
    const a = await isolatedOrg();
    const b = await isolatedOrg();
    await setMetricTarget(a.ctx("HR_ADMIN"), { metricId: "time-to-fill", value: "45", effectiveFrom: "2026-01-01" });
    expect(await listMetricTargets(b.ctx("COMPANY_ADMIN"))).toEqual([]);
  });
});

describe("recruitment cost lines", () => {
  it("are entered by whoever may manage HR, against a requisition: refused for every role without hr.manage", async () => {
    const t = await isolatedOrg();
    const r = await db.jobRequisition.create({ data: { organizationId: t.org.id, requisitionNumber: `REQ-T-${uid()}`, title: "X", categoryId: t.guardId, justification: "t", requestedBy: "t", requestedById: "t", status: "APPROVED", headcount: 1 } as never });
    const roles: Role[] = ["SUPER_ADMIN", "COMPANY_ADMIN", "HR_ADMIN", "HR_OFFICER", "OPERATIONS", "PAYROLL_ADMIN", "FINANCE", "AUDITOR", "SUPERVISOR", "EMPLOYEE", "CLIENT_APPROVER", "CLIENT_HR", "SALES_REP"];
    for (const role of roles) {
      const input = { requisitionId: r.id, category: "JOB_ADVERT" as const, amount: "100.00", incurredOn: "2026-10-01" };
      if (can(role, "hr.manage")) await expect(addRecruitmentCost(t.ctx(role), input), role).resolves.toBeTruthy();
      else await expect(addRecruitmentCost(t.ctx(role), input), role).rejects.toThrow(/permission/);
    }
  });

  it("must be a positive amount to the kobo, a known category, dated today or earlier, with a note of at most 200 characters", async () => {
    const t = await isolatedOrg();
    const hr = t.ctx("HR_ADMIN");
    const r = await db.jobRequisition.create({ data: { organizationId: t.org.id, requisitionNumber: `REQ-T-${uid()}`, title: "X", categoryId: t.guardId, justification: "t", requestedBy: "t", requestedById: "t", status: "APPROVED", headcount: 1 } as never });
    const ok = { requisitionId: r.id, category: "JOB_ADVERT" as const, amount: "100.00", incurredOn: "2026-10-01" };
    await expect(addRecruitmentCost(hr, { ...ok, amount: "0" })).rejects.toThrow(/above zero|greater/i);
    await expect(addRecruitmentCost(hr, { ...ok, amount: "-5.00" })).rejects.toThrow();
    await expect(addRecruitmentCost(hr, { ...ok, amount: "10.005" })).rejects.toThrow(/kobo|decimal/i);
    await expect(addRecruitmentCost(hr, { ...ok, category: "SALARY" as never })).rejects.toThrow(/category/i);
    const future = new Date(todayUtc().getTime() + 3 * 86400000).toISOString().slice(0, 10);
    await expect(addRecruitmentCost(hr, { ...ok, incurredOn: future })).rejects.toThrow(/future/i);
    await expect(addRecruitmentCost(hr, { ...ok, note: "x".repeat(201) })).rejects.toThrow(/200/);
    await expect(addRecruitmentCost(hr, { ...ok, requisitionId: "no-such-requisition" })).rejects.toThrow(/requisition/i);
  });

  it("belong to one company: a requisition of another company is refused", async () => {
    const a = await isolatedOrg();
    const b = await isolatedOrg();
    const r = await db.jobRequisition.create({ data: { organizationId: a.org.id, requisitionNumber: `REQ-T-${uid()}`, title: "X", categoryId: a.guardId, justification: "t", requestedBy: "t", requestedById: "t", status: "APPROVED", headcount: 1 } as never });
    await expect(addRecruitmentCost(b.ctx("HR_ADMIN"), { requisitionId: r.id, category: "JOB_ADVERT", amount: "100.00", incurredOn: "2026-10-01" })).rejects.toThrow(/requisition/i);
    await addRecruitmentCost(a.ctx("HR_ADMIN"), { requisitionId: r.id, category: "JOB_ADVERT", amount: "100.00", incurredOn: "2026-10-01" });
    await expect(listRecruitmentCosts(b.ctx("HR_ADMIN"), r.id)).resolves.toEqual([]);
  });

  it("are voided with a reason, never deleted: the line stays in the list marked void, a second void is refused, and the audit log holds ids, the category and the amount, not the note or the reason", async () => {
    const t = await isolatedOrg();
    const hr = t.ctx("HR_ADMIN");
    const r = await db.jobRequisition.create({ data: { organizationId: t.org.id, requisitionNumber: `REQ-T-${uid()}`, title: "X", categoryId: t.guardId, justification: "t", requestedBy: "t", requestedById: "t", status: "APPROVED", headcount: 1 } as never });
    const line = await addRecruitmentCost(hr, { requisitionId: r.id, category: "AGENCY_FEE", amount: "75000.10", incurredOn: "2026-10-01", note: "Invoice 4471 from Acme Staffing" });
    await expect(voidRecruitmentCost(hr, line.id, "no")).rejects.toThrow(/reason/i);
    await voidRecruitmentCost(hr, line.id, "Entered twice by mistake");
    await expect(voidRecruitmentCost(hr, line.id, "Entered twice by mistake")).rejects.toThrow(/already/i);
    const rows = await listRecruitmentCosts(hr, r.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ category: "AGENCY_FEE", amount: 75000.1, voided: true, incurredOn: "2026-10-01" });
    expect(await db.recruitmentCostLine.count({ where: { organizationId: t.org.id } })).toBe(1);
    const log = await db.auditLog.findMany({ where: { organizationId: t.org.id, entity: "RecruitmentCostLine" } });
    expect(log.map((l) => l.action).sort()).toEqual(["RECRUITMENT_COST_ADD", "RECRUITMENT_COST_VOID"]);
    const text = JSON.stringify(log);
    expect(text).not.toMatch(/Acme Staffing|4471|Entered twice/);
    expect(text).toContain("75000.10");
  });
});

describe("the 'accepted on' day on an offer", () => {
  async function sentOffer() {
    const t = await isolatedOrg();
    const hr = t.ctx("HR_ADMIN");
    const r = await db.jobRequisition.create({ data: { organizationId: t.org.id, requisitionNumber: `REQ-T-${uid()}`, title: "X", categoryId: t.guardId, justification: "t", requestedBy: "t", requestedById: "t", status: "APPROVED", approvedAt: day("2026-09-01"), headcount: 1 } as never });
    const c = await db.candidate.create({ data: { organizationId: t.org.id, candidateNumber: `CN-T-${uid()}`, requisitionId: r.id, firstName: "A", lastName: "Zzperson", stage: "OFFER", createdBy: "t" } as never });
    const o = await db.jobOffer.create({
      data: { organizationId: t.org.id, offerNumber: `OFF-T-${uid()}`, candidateId: c.id, jobTitle: "Role", monthlyGross: 1, startDate: day("2026-12-01"), validUntil: day("2030-01-01"), status: "SENT", createdBy: "t", createdById: "t", sentAt: day("2026-10-01") } as never,
    });
    return { t, hr, o };
  }

  it("is the day HR says the candidate accepted, kept with the answer and in the audit log", async () => {
    const { t, hr, o } = await sentOffer();
    const u = await recordOfferResponse(hr, o.id, "ACCEPTED", undefined, "2026-10-08");
    expect(u.status).toBe("ACCEPTED");
    expect(u.acceptedOn!.toISOString().slice(0, 10)).toBe("2026-10-08");
    expect(u.respondedAt).not.toBeNull(); // the moment it was recorded is still kept
    const log = await db.auditLog.findFirstOrThrow({ where: { organizationId: t.org.id, action: "OFFER_ACCEPTED" } });
    expect(JSON.stringify(log.newValue)).toContain("2026-10-08");
  });

  it("is today when HR gives no day", async () => {
    const { hr, o } = await sentOffer();
    const u = await recordOfferResponse(hr, o.id, "ACCEPTED");
    expect(u.acceptedOn!.toISOString().slice(0, 10)).toBe(todayUtc().toISOString().slice(0, 10));
  });

  it("can never be in the future or before the offer was sent, and only an acceptance has one", async () => {
    const { hr, o } = await sentOffer();
    const future = new Date(todayUtc().getTime() + 3 * 86400000).toISOString().slice(0, 10);
    await expect(recordOfferResponse(hr, o.id, "ACCEPTED", undefined, future)).rejects.toThrow(/future/i);
    await expect(recordOfferResponse(hr, o.id, "ACCEPTED", undefined, "2026-09-30")).rejects.toThrow(/before.*sent/i);
    await expect(recordOfferResponse(hr, o.id, "ACCEPTED", undefined, "not-a-date")).rejects.toThrow(/date/i);
    await expect(recordOfferResponse(hr, o.id, "DECLINED", "Took another job", "2026-10-08")).rejects.toThrow(/only.*acceptance/i);
    expect((await db.jobOffer.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("SENT"); // nothing was recorded by any refusal
  });
});

describe("one company never sees another's figures", () => {
  it("an empty company next to a full one shows nothing of it", async () => {
    await world();
    const other = await isolatedOrg();
    const r = await recruitmentReport(other.ctx("COMPANY_ADMIN"), "2026-10", TODAY);
    expect(card(r, "time-to-fill").value).toBeNull();
    expect(card(r, "cost-per-hire").value).toBeNull();
    expect(r.funnel.stages.every((s) => s.count === 0)).toBe(true);
    expect(r.ageing.requisitions.open).toBe(0);
    expect(r.bySource).toEqual([]);
  });
});

describe("what it never shows", () => {
  it("holds no candidate's name or number, no requisition number and no cost note, and claims no cause", async () => {
    const w = await world();
    const text = JSON.stringify(await recruitmentReport(w.analyst, "2026-10", TODAY));
    expect(text).not.toMatch(/Zzperson|Cand\d|Hire\d|CN-T|REQ-T|OFF-T/);
    expect(text).not.toMatch(/\bcaused\b|\bbecause\b/i);
  });
});
