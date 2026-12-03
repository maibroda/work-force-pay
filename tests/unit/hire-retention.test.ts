import { describe, expect, it } from "vitest";
import { MIN_COHORT, RETENTION_MARKS, cohortComplete, cohortOf, markDate, ratePct, retentionRates, stateAtMark, type RetentionHire } from "@/lib/hire-retention";

/**
 * HR analytics, PIECE A3 (the founder's choices of 2026-12-03): new-hire retention by start-month cohort. Of the direct employees who started in a month, how many were still employed 30, 60, 90,
 * 180 and 365 days after their start date. A person is gone ON their exit date (as in the Attrition report and the dashboard headcount). A cohort is measured at a mark only when EVERY member's
 * mark day has passed, so a young cohort is never shown as if it had lost people it simply has not had time to lose. A cohort of fewer than five hires shows its counts and no percentage. The
 * hires below are invented.
 */
const hire = (id: string, hireDate: string, over: Partial<RetentionHire> = {}): RetentionHire => ({ id, hireDate, exitDate: null, status: "ACTIVE", type: "PERMANENT", ...over });

describe("the marks and the cohorts", () => {
  it("are 30, 60, 90, 180 and 365 days after the start date, and a cohort is the start month", () => {
    expect([...RETENTION_MARKS]).toEqual([30, 60, 90, 180, 365]);
    expect(cohortOf("2026-03-15")).toBe("2026-03");
    expect(markDate("2026-01-10", 30)).toBe("2026-02-09");
    expect(markDate("2026-12-20", 60)).toBe("2027-02-18");
    expect(MIN_COHORT).toBe(5);
  });

  it("measures a cohort at a mark only once the mark day of its LAST possible starter has passed", () => {
    // the March 2026 cohort's last starter could have started on 31 March; 30 days later is 30 April
    expect(cohortComplete("2026-03", 30, "2026-04-29")).toBe(false);
    expect(cohortComplete("2026-03", 30, "2026-04-30")).toBe(true);
    expect(cohortComplete("2026-03", 365, "2027-03-30")).toBe(false);
    expect(cohortComplete("2026-03", 365, "2027-03-31")).toBe(true);
  });
});

describe("whether someone was still employed at a mark", () => {
  it("is retained when there is no exit, or the exit is after the mark day; left when the exit is on the mark day or before it (gone ON the exit date)", () => {
    const h = hire("a", "2026-01-10"); // 30-day mark: 2026-02-09
    expect(stateAtMark(h, 30)).toBe("RETAINED");
    expect(stateAtMark({ ...h, exitDate: "2026-02-10" }, 30)).toBe("RETAINED");
    expect(stateAtMark({ ...h, exitDate: "2026-02-09", status: "RESIGNED" }, 30)).toBe("LEFT");
    expect(stateAtMark({ ...h, exitDate: "2026-01-20", status: "RESIGNED" }, 30)).toBe("LEFT");
  });

  it("is unknown, never assumed, for someone whose status says they left but who has no exit date", () => {
    expect(stateAtMark(hire("a", "2026-01-10", { status: "TERMINATED" }), 30)).toBe("UNKNOWN");
    expect(stateAtMark(hire("a", "2026-01-10", { status: "ON_LEAVE" }), 30)).toBe("RETAINED");
  });
});

describe("the rate", () => {
  it("is the share still employed among those whose outcome is known, to one decimal, rounded half up", () => {
    expect(ratePct(5, 1)).toBe(83.3);
    expect(ratePct(4, 2)).toBe(66.7);
    expect(ratePct(1, 7)).toBe(12.5);
    expect(ratePct(1, 15)).toBe(6.3); // 6.25 rounds half up
    expect(ratePct(0, 0)).toBeNull();
  });
});

describe("retention by start month", () => {
  // March 2026 cohort of six, all permanent: leavers on day 20, 60 (the mark day itself), 100, 200 and 400 after the start; one still employed
  const start = "2026-03-10";
  const leave = (n: number) => {
    const t = new Date(`${start}T00:00:00Z`);
    t.setUTCDate(t.getUTCDate() + n);
    return t.toISOString().slice(0, 10);
  };
  const six = [20, 60, 100, 200, 400, null].map((n, i) => hire(`m${i}`, start, n === null ? {} : { exitDate: leave(n), status: "RESIGNED" }));
  const TODAY = "2028-01-01"; // every mark of the March 2026 cohort has passed

  it("counts who was still employed at each mark, and gives the rate", () => {
    const r = retentionRates(six, ["2026-03"], TODAY);
    const row = r.cohorts[0];
    expect(row).toMatchObject({ cohort: "2026-03", hires: 6, shown: true });
    expect(RETENTION_MARKS.map((m) => [m, row.marks[m].retained, row.marks[m].left, row.marks[m].ratePct])).toEqual([
      [30, 5, 1, 83.3],
      [60, 4, 2, 66.7], // the leaver on day 60 is gone on the mark day
      [90, 4, 2, 66.7],
      [180, 3, 3, 50],
      [365, 2, 4, 33.3], // the leaver on day 400 was still employed at 365
    ]);
  });

  it("leaves a mark that has not been reached for every member as 'not yet': no figure, never zero", () => {
    // on 2026-05-15 only the 30 day mark of a March cohort is complete (31 March + 30 = 30 April); the 60 day mark is not (31 March + 60 = 30 May)
    const r = retentionRates(six, ["2026-03"], "2026-05-15");
    const m = r.cohorts[0].marks;
    expect(m[30].measurable).toBe(true);
    for (const k of [60, 90, 180, 365] as const) expect(m[k]).toMatchObject({ measurable: false, retained: 0, left: 0, ratePct: null });
  });

  it("shows a cohort of fewer than five hires with its counts and no percentage, and always shows the overall row", () => {
    const small = [hire("s1", "2026-03-10"), hire("s2", "2026-03-10", { exitDate: "2026-03-20", status: "RESIGNED" })];
    const r = retentionRates(small, ["2026-03"], TODAY);
    const row = r.cohorts[0];
    expect(row).toMatchObject({ hires: 2, shown: false });
    expect(row.marks[30]).toMatchObject({ retained: 1, left: 1, ratePct: null });
    expect(r.overall.marks[30]).toMatchObject({ retained: 1, left: 1, ratePct: 50 });
  });

  it("puts a hire with an unknown outcome in neither the retained nor the left, counts it apart, and warns", () => {
    const odd = [...six.slice(0, 4), hire("u", start, { status: "TERMINATED" }), hire("v", start)];
    const r = retentionRates(odd, ["2026-03"], TODAY);
    expect(r.cohorts[0].marks[30]).toMatchObject({ unknown: 1, retained: 4, left: 1 });
    expect(r.statusWithoutExitDate).toBe(1);
  });

  it("leaves out consultants and interns and says how many, counts someone with no contract as direct but flagged, and ignores hires outside the cohorts shown", () => {
    const mixed = [...six, hire("c", start, { type: "CONSULTANT" }), hire("i", start, { type: "INTERNSHIP" }), hire("n", start, { type: "UNKNOWN" }), hire("old", "2025-01-10"), hire("future", "2026-06-01")];
    const r = retentionRates(mixed, ["2026-03"], TODAY);
    expect(r.cohorts[0].hires).toBe(7); // six permanent and the one with no contract
    expect(r.cohorts[0].unknownType).toBe(1);
    expect(r.excludedSeparate).toBe(2);
  });

  it("counts someone whose exit date is before their start date as having left, and reports it", () => {
    const bad = [...six.slice(0, 5), hire("x", start, { exitDate: "2026-02-01", status: "EXITED" })];
    const r = retentionRates(bad, ["2026-03"], TODAY);
    expect(r.exitBeforeStart).toBe(1);
    expect(r.cohorts[0].marks[30].left).toBe(2); // the leaver on day 20 and this one
  });

  it("adds up only the cohorts that are measurable at a mark for the overall row", () => {
    const march = six;
    const june = [1, 2, 3, 4, 5].map((i) => hire(`j${i}`, "2026-06-10", i === 1 ? { exitDate: "2026-06-25", status: "RESIGNED" } : {}));
    // on 2026-10-15 both cohorts are complete at 30, 60 and 90 (June: 30 June + 90 = 28 September); only March is complete at 180 (31 March + 180 = 27 September); neither is at 365
    const r = retentionRates([...march, ...june], ["2026-03", "2026-06"], "2026-10-15");
    expect(r.overall.marks[30]).toMatchObject({ measurable: true, retained: 9, left: 2, ratePct: 81.8 }); // 5 + 4 and 1 + 1 of 11
    expect(r.overall.marks[180]).toMatchObject({ measurable: true, retained: 3, left: 3 }); // March only
    expect(r.overall.marks[365]).toMatchObject({ measurable: false, ratePct: null });
  });
});
