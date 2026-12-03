import { describe, expect, it } from "vitest";
import { BREAKDOWNS, BREAKDOWN_LABELS, MIN_RESPONSES, NPS_MAX, NPS_MIN, npsClass, npsSummarise } from "@/lib/survey";
import { ACTION_STATUSES, ACTION_STATUS_LABELS, actionOverdue, outcomeRequired } from "@/lib/survey-actions";

/**
 * HR analytics, PIECE A2 (docs/plans/hr-analytics-plan.md; the founder's choices of 2026-12-03): the 0 to 10 eNPS question, the breakdowns a survey can use (still ONE per survey) and the
 * action tracker. Pure rules, no database. The founder's definition of eNPS: 9 or 10 are promoters, 7 or 8 passives, 0 to 6 detractors; eNPS = % promoters minus % detractors, a whole
 * number from -100 to +100, rounded half up (towards the higher number), shown only from five answers.
 */
const many = (n: number, v: number) => Array.from({ length: n }, () => v);

describe("the eNPS scale", () => {
  it("runs from 0 to 10", () => {
    expect([NPS_MIN, NPS_MAX]).toEqual([0, 10]);
  });

  it("classes 9 and 10 as promoters, 7 and 8 as passives and 0 to 6 as detractors", () => {
    expect([10, 9].map(npsClass)).toEqual(["PROMOTER", "PROMOTER"]);
    expect([8, 7].map(npsClass)).toEqual(["PASSIVE", "PASSIVE"]);
    expect([6, 5, 4, 3, 2, 1, 0].map(npsClass)).toEqual(Array(7).fill("DETRACTOR"));
  });
});

describe("the eNPS of a group of answers", () => {
  it("is the percentage of promoters minus the percentage of detractors", () => {
    // 10 answers: 5 promoters, 3 passives, 2 detractors: 50% - 20% = 30
    const s = npsSummarise([...many(3, 10), ...many(2, 9), ...many(3, 8), ...many(2, 4)]);
    expect(s).toMatchObject({ shown: true, count: 10, promoters: 5, passives: 3, detractors: 2, enps: 30 });
    expect(s.promoterPct).toBe(50);
    expect(s.passivePct).toBe(30);
    expect(s.detractorPct).toBe(20);
  });

  it("can be as low as -100 and as high as +100", () => {
    expect(npsSummarise(many(5, 0)).enps).toBe(-100);
    expect(npsSummarise(many(5, 10)).enps).toBe(100);
    expect(npsSummarise(many(5, 7)).enps).toBe(0); // all passive
  });

  it("rounds to a whole number half up, towards the higher number, and never shows a fraction", () => {
    // 8 answers: 3 promoters, 5 detractors: (3 - 5) / 8 = -25
    expect(npsSummarise([...many(3, 9), ...many(5, 1)]).enps).toBe(-25);
    // 6 answers: 2 promoters, 1 detractor, 3 passive: 1/6 = 16.67 -> 17
    expect(npsSummarise([...many(2, 9), ...many(1, 2), ...many(3, 8)]).enps).toBe(17);
    // 8 answers: 3 promoters, 4 passive, 1 detractor: 2/8 = 25 exactly
    expect(npsSummarise([...many(3, 10), ...many(4, 7), ...many(1, 0)]).enps).toBe(25);
    // 16 answers: 5 promoters, 11 passive, 0 detractors: 31.25 -> 31;  and 3 promoters, 5 detractors, 8 passive: -12.5 -> -12 (half up)
    expect(npsSummarise([...many(5, 9), ...many(11, 7)]).enps).toBe(31);
    expect(npsSummarise([...many(3, 9), ...many(5, 3), ...many(8, 7)]).enps).toBe(-12);
    expect(Number.isInteger(npsSummarise([...many(2, 9), ...many(1, 2), ...many(4, 8)]).enps)).toBe(true);
  });

  it("shows nothing below five answers: no count, no split, no eNPS", () => {
    expect(MIN_RESPONSES).toBe(5);
    const s = npsSummarise(many(4, 10));
    expect(s).toMatchObject({ shown: false, count: null, promoters: null, passives: null, detractors: null, enps: null });
    expect(npsSummarise([])).toMatchObject({ shown: false, count: 0, enps: null });
  });

  it("ignores a value that is not a whole number from 0 to 10", () => {
    expect(npsSummarise([...many(5, 9), 11, -1, 4.5]).count).toBe(5);
  });

  it("keeps every score from 0 to 10 in the distribution", () => {
    const s = npsSummarise([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(Object.keys(s.distribution!)).toHaveLength(11);
    expect(s.distribution![0]).toBe(1);
    expect(s.distribution![10]).toBe(1);
  });
});

describe("what a survey's results can be broken down by", () => {
  it("is one of role, department, state or deployed site; a survey still takes only one", () => {
    expect([...BREAKDOWNS]).toEqual(["ROLE", "DEPARTMENT", "STATE", "SITE"]);
    for (const b of BREAKDOWNS) expect(BREAKDOWN_LABELS[b].length).toBeGreaterThan(2);
    expect(BREAKDOWN_LABELS.SITE).toMatch(/site/i);
    expect(BREAKDOWN_LABELS.STATE).toMatch(/state/i);
  });
});

describe("the action tracker's statuses", () => {
  it("are planned, in progress, done and dropped, each with a plain label", () => {
    expect([...ACTION_STATUSES]).toEqual(["PLANNED", "IN_PROGRESS", "DONE", "DROPPED"]);
    for (const s of ACTION_STATUSES) expect(ACTION_STATUS_LABELS[s].length).toBeGreaterThan(3);
  });

  it("need a written outcome once an action is done or dropped, and not before", () => {
    expect(outcomeRequired("DONE")).toBe(true);
    expect(outcomeRequired("DROPPED")).toBe(true);
    expect(outcomeRequired("PLANNED")).toBe(false);
    expect(outcomeRequired("IN_PROGRESS")).toBe(false);
  });

  it("are overdue once the due day has passed and the action is not done or dropped; due today is not yet overdue", () => {
    expect(actionOverdue("PLANNED", "2026-12-01", "2026-12-02")).toBe(true);
    expect(actionOverdue("IN_PROGRESS", "2026-12-01", "2026-12-02")).toBe(true);
    expect(actionOverdue("PLANNED", "2026-12-02", "2026-12-02")).toBe(false);
    expect(actionOverdue("DONE", "2026-12-01", "2026-12-02")).toBe(false);
    expect(actionOverdue("DROPPED", "2026-12-01", "2026-12-02")).toBe(false);
  });
});
