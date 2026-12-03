import { describe, expect, it } from "vitest";
import {
  ALERT_NOTE_MAX,
  CARD_COLUMNS,
  cardTableRows,
  ALERT_STATUSES,
  SCORECARD_DEFINITIONS,
  SCORECARD_IDS,
  alertCandidates,
  alertOverdue,
  alertTransitionAllowed,
  figureText,
  noteRequired,
  parseSnapshot,
  renderAlertEmail,
  rowStatusText,
  scorecardRow,
  scorecardTableRows,
  serialiseSnapshot,
  SCORECARD_COLUMNS,
  type ScorecardRow,
} from "@/lib/scorecard";
import { scorecardLines, scorecardPdf } from "@/lib/scorecard-pdf";
import { METRIC_REGISTRY } from "@/lib/hr-metrics";
import { RECRUITMENT_REGISTRY } from "@/lib/recruitment-metrics";
import { PRODUCTIVITY_REGISTRY } from "@/lib/productivity-metrics";
import { HR_INVESTMENT_REGISTRY } from "@/lib/hr-investment";

const def = (id: string) => SCORECARD_DEFINITIONS.find((d) => d.id === id)!;

describe("the scorecard's figures (A7)", () => {
  it("has the ten headline figures the founder named, in a fixed order", () => {
    expect(SCORECARD_IDS).toEqual(["headcount", "turnover", "workforce-cost", "revenue", "time-to-fill", "cost-per-hire", "absenteeism-rate", "post-coverage", "hr-investment-share", "engagement"]);
    expect(SCORECARD_DEFINITIONS.map((d) => d.id)).toEqual([...SCORECARD_IDS]);
  });

  it("takes each name, unit and better-direction from the registry that owns the figure, never a second copy", () => {
    const pairs: Array<[string, { name: string; unit: string; betterWhen: string }]> = [
      ["headcount", METRIC_REGISTRY.headcount],
      ["turnover", METRIC_REGISTRY.turnover],
      ["workforce-cost", METRIC_REGISTRY["workforce-cost"]],
      ["revenue", METRIC_REGISTRY.revenue],
      ["time-to-fill", RECRUITMENT_REGISTRY["time-to-fill"]],
      ["cost-per-hire", RECRUITMENT_REGISTRY["cost-per-hire"]],
      ["absenteeism-rate", PRODUCTIVITY_REGISTRY["absenteeism-rate"]],
      ["post-coverage", PRODUCTIVITY_REGISTRY["post-coverage"]],
      ["hr-investment-share", HR_INVESTMENT_REGISTRY["hr-investment-share"]],
    ];
    for (const [id, reg] of pairs) {
      expect(def(id).name).toBe(reg.name);
      expect(def(id).unit).toBe(reg.unit);
      expect(def(id).betterWhen).toBe(reg.betterWhen);
    }
  });

  it("engagement is the eNPS: higher is better, and it has no target", () => {
    expect(def("engagement").unit).toBe("score");
    expect(def("engagement").betterWhen).toBe("higher");
    expect(def("engagement").targetable).toBe(false);
  });

  it("only the figures that can have a target are marked targetable", () => {
    const targetable = SCORECARD_DEFINITIONS.filter((d) => d.targetable).map((d) => d.id);
    expect(targetable).toEqual(["time-to-fill", "cost-per-hire", "absenteeism-rate", "post-coverage"]);
  });

  it("every figure says where it comes from", () => {
    for (const d of SCORECARD_DEFINITIONS) expect(d.source.length).toBeGreaterThan(5);
  });
});

describe("one scorecard row", () => {
  it("meets a lower-is-better target when at or under it, misses when over", () => {
    expect(scorecardRow(def("absenteeism-rate"), { value: 4, previous: 5, target: 5 }).targetStatus).toBe("MEETS");
    expect(scorecardRow(def("absenteeism-rate"), { value: 5, previous: 5, target: 5 }).targetStatus).toBe("MEETS");
    expect(scorecardRow(def("absenteeism-rate"), { value: 5.1, previous: 5, target: 5 }).targetStatus).toBe("MISSES");
  });

  it("meets a higher-is-better target when at or over it", () => {
    expect(scorecardRow(def("post-coverage"), { value: 95, previous: 90, target: 95 }).targetStatus).toBe("MEETS");
    expect(scorecardRow(def("post-coverage"), { value: 94.9, previous: 90, target: 95 }).targetStatus).toBe("MISSES");
  });

  it("a figure with no target has no target status and never counts as missing", () => {
    const r = scorecardRow(def("time-to-fill"), { value: 99, previous: 10, target: null });
    expect(r.targetStatus).toBe("NO_TARGET");
    expect(r.target).toBeNull();
  });

  it("a figure that cannot have a target ignores any target passed in (headcount, cost, share, engagement)", () => {
    for (const id of ["headcount", "workforce-cost", "hr-investment-share", "engagement"]) {
      const r = scorecardRow(def(id), { value: 10, previous: 5, target: 3 });
      expect(r.target).toBeNull();
      expect(r.targetStatus).toBe("NO_TARGET");
    }
  });

  it("a target with no figure is unknown, and the row says why there is no figure", () => {
    const r = scorecardRow(def("cost-per-hire"), { value: null, previous: 100, target: 50 });
    expect(r.targetStatus).toBe("UNKNOWN");
    expect(r.notAvailable).toBeTruthy();
    const given = scorecardRow(def("cost-per-hire"), { value: null, previous: null, target: null, notAvailable: "No hires this month." });
    expect(given.notAvailable).toBe("No hires this month.");
  });

  it("works out the change against the previous month in the figure's own better direction", () => {
    expect(scorecardRow(def("turnover"), { value: 2, previous: 3 }).change).toBe("BETTER");
    expect(scorecardRow(def("turnover"), { value: 4, previous: 3 }).change).toBe("WORSE");
    expect(scorecardRow(def("headcount"), { value: 12, previous: 10 }).change).toBe("CHANGED");
    expect(scorecardRow(def("revenue"), { value: null, previous: 10 }).change).toBe("UNKNOWN");
  });

  it("a figure the viewer may not see is marked restricted and carries no number", () => {
    const r = scorecardRow(def("engagement"), { value: 40, previous: 30, restricted: true });
    expect(r.value).toBeNull();
    expect(r.previous).toBeNull();
    expect(r.restricted).toBe(true);
    expect(r.notAvailable).toMatch(/survey/i);
  });
});

describe("how a figure is written", () => {
  it("counts are whole numbers, percentages show one decimal, days one decimal", () => {
    expect(figureText("count", 1234)).toBe("1,234");
    expect(figureText("percent", 12.5)).toBe("12.5%");
    expect(figureText("percent", 12)).toBe("12.0%");
    expect(figureText("days", 31.25)).toBe("31.3");
  });
  it("naira show kobo, with a thousands separator, and the word NGN so a PDF can print it", () => {
    expect(figureText("naira", 1234567.5)).toBe("NGN 1,234,567.50");
    expect(figureText("naira", 0.05)).toBe("NGN 0.05");
    expect(figureText("naira", 999999999999.99)).toBe("NGN 999,999,999,999.99");
  });
  it("the eNPS is a whole number with a sign", () => {
    expect(figureText("score", 40)).toBe("+40");
    expect(figureText("score", -12)).toBe("-12");
    expect(figureText("score", 0)).toBe("0");
  });
  it("no figure is a dash", () => {
    expect(figureText("naira", null)).toBe("-");
  });
  it("status words", () => {
    const r = (v: number | null, t: number | null) => scorecardRow(def("absenteeism-rate"), { value: v, previous: null, target: t });
    expect(rowStatusText(r(4, 5))).toBe("Meets target");
    expect(rowStatusText(r(6, 5))).toBe("Misses target");
    expect(rowStatusText(r(6, null))).toBe("No target");
    expect(rowStatusText(r(null, 5))).toBe("No figure");
    expect(rowStatusText(r(null, null))).toBe("No figure");
  });
});

describe("the alert rule: a month's figure that misses its target", () => {
  const rows = (): ScorecardRow[] => [
    scorecardRow(def("absenteeism-rate"), { value: 8, previous: 4, target: 5 }), // misses
    scorecardRow(def("post-coverage"), { value: 99, previous: 90, target: 95 }), // meets
    scorecardRow(def("time-to-fill"), { value: 80, previous: 20, target: null }), // no target
    scorecardRow(def("cost-per-hire"), { value: null, previous: 20, target: 100 }), // no figure
    scorecardRow(def("turnover"), { value: 30, previous: 1, target: null }), // can have no target
    scorecardRow(def("headcount"), { value: 1, previous: 100, target: 50 }), // ignores target
  ];
  it("raises one alert for each figure that misses and none for any other state", () => {
    const c = alertCandidates(rows());
    expect(c.map((x) => x.metricId)).toEqual(["absenteeism-rate"]);
    expect(c[0]).toMatchObject({ value: 8, target: 5, unit: "percent", betterWhen: "lower" });
  });
  it("a restricted row is never alerted on", () => {
    expect(alertCandidates([scorecardRow(def("engagement"), { value: 1, previous: null, restricted: true })])).toEqual([]);
  });
});

describe("following an alert up", () => {
  it("has the four statuses", () => {
    expect([...ALERT_STATUSES]).toEqual(["OPEN", "IN_PROGRESS", "RESOLVED", "DISMISSED"]);
  });
  it("an open or in-progress alert can move to any other status; a closed one can only be reopened", () => {
    expect(alertTransitionAllowed("OPEN", "IN_PROGRESS")).toBe(true);
    expect(alertTransitionAllowed("OPEN", "DISMISSED")).toBe(true);
    expect(alertTransitionAllowed("IN_PROGRESS", "RESOLVED")).toBe(true);
    expect(alertTransitionAllowed("IN_PROGRESS", "OPEN")).toBe(true);
    expect(alertTransitionAllowed("RESOLVED", "OPEN")).toBe(true);
    expect(alertTransitionAllowed("DISMISSED", "OPEN")).toBe(true);
    expect(alertTransitionAllowed("RESOLVED", "DISMISSED")).toBe(false);
    expect(alertTransitionAllowed("DISMISSED", "IN_PROGRESS")).toBe(false);
    expect(alertTransitionAllowed("OPEN", "OPEN")).toBe(false);
  });
  it("resolving or dismissing needs a note; the others do not", () => {
    expect(noteRequired("RESOLVED")).toBe(true);
    expect(noteRequired("DISMISSED")).toBe(true);
    expect(noteRequired("OPEN")).toBe(false);
    expect(noteRequired("IN_PROGRESS")).toBe(false);
    expect(ALERT_NOTE_MAX).toBe(300);
  });
  it("is overdue only while open or in progress and past its due day", () => {
    expect(alertOverdue("OPEN", "2026-11-10", "2026-11-11")).toBe(true);
    expect(alertOverdue("IN_PROGRESS", "2026-11-10", "2026-11-10")).toBe(false);
    expect(alertOverdue("RESOLVED", "2026-11-10", "2026-12-31")).toBe(false);
    expect(alertOverdue("OPEN", null, "2026-12-31")).toBe(false);
  });
});

describe("the monthly email", () => {
  const alerts = [
    { metricId: "absenteeism-rate", name: "Absenteeism rate", unit: "percent" as const, value: 8, target: 5 },
    { metricId: "cost-per-hire", name: "Cost per hire", unit: "naira" as const, value: 250000.5, target: 200000 },
  ];
  it("names each figure with its value and target and says how many", () => {
    const m = renderAlertEmail({ orgName: "Acme Ltd", month: "2026-10", alerts, appUrl: "https://app.example.test/" });
    expect(m.subject).toBe("Acme Ltd: 2 HR figures missed their target in 2026-10");
    expect(m.text).toContain("Absenteeism rate: 8.0% against a target of 5.0%");
    expect(m.text).toContain("Cost per hire: NGN 250,000.50 against a target of NGN 200,000.00");
    expect(m.text).toContain("https://app.example.test/analytics/alerts?month=2026-10");
    expect(m.html).toContain("Absenteeism rate");
  });
  it("uses the singular for one figure", () => {
    expect(renderAlertEmail({ orgName: "Acme Ltd", month: "2026-10", alerts: alerts.slice(0, 1), appUrl: "https://x.test" }).subject).toBe("Acme Ltd: 1 HR figure missed its target in 2026-10");
  });
  it("escapes the company name in the html", () => {
    const m = renderAlertEmail({ orgName: "A <b>&</b> Co", month: "2026-10", alerts, appUrl: "https://x.test" });
    expect(m.html).not.toContain("<b>&</b>");
    expect(m.html).toContain("A &lt;b&gt;&amp;&lt;/b&gt; Co");
  });
});

describe("a frozen month's snapshot", () => {
  const rows = [scorecardRow(def("absenteeism-rate"), { value: 8, previous: 4, target: 5 }), scorecardRow(def("revenue"), { value: null, previous: 10 })];
  it("round-trips every row exactly", () => {
    const json = JSON.parse(JSON.stringify(serialiseSnapshot("2026-10", rows)));
    expect(parseSnapshot(json)).toEqual(rows);
  });
  it("refuses anything that is not a snapshot of this version", () => {
    expect(parseSnapshot(null)).toBeNull();
    expect(parseSnapshot({})).toBeNull();
    expect(parseSnapshot({ version: 99, month: "2026-10", rows })).toBeNull();
    expect(parseSnapshot({ version: 1, month: "2026-10", rows: [{ id: "nonsense" }] })).toBeNull();
    expect(parseSnapshot({ version: 1, month: "2026-10", rows: "x" })).toBeNull();
  });
});

describe("the download table", () => {
  const rows = [scorecardRow(def("absenteeism-rate"), { value: 8, previous: 4, target: 5 }), scorecardRow(def("revenue"), { value: 1000.5, previous: null })];
  it("has one table row per figure with the numbers as numbers and the status in words", () => {
    const t = scorecardTableRows(rows, false);
    expect(t).toHaveLength(2);
    expect(t[0]).toMatchObject({ figure: "Absenteeism rate", area: "Productivity", unit: "percent", value: 8, previous: 4, target: 5, status: "Misses target", basis: "Live" });
    expect(t[1]).toMatchObject({ value: 1000.5, previous: null, target: null, status: "No target" });
  });
  it("marks every row of a frozen month as frozen", () => {
    expect(scorecardTableRows(rows, true).every((r) => r.basis === "Frozen")).toBe(true);
  });
  it("columns match the keys of the rows", () => {
    const keys = Object.keys(scorecardTableRows(rows, false)[0]);
    expect(SCORECARD_COLUMNS.map((c) => c.key).sort()).toEqual(keys.sort());
  });
});

describe("each analytics page's cards as a download table", () => {
  const cards = [
    { name: "Time to fill", unit: "days", value: 31.5, previous: 40, status: "BETTER", target: 30, targetStatus: "MISSES", notAvailable: null },
    { name: "Headcount (direct employees)", unit: "count", value: 12, previous: 12, status: "UNCHANGED", notAvailable: null },
    { name: "Invoiced revenue", unit: "naira", value: null, previous: 10, status: "UNKNOWN", notAvailable: "No invoice was issued." },
  ];
  it("has one row per card; numbers stay numbers and words say what they mean", () => {
    const t = cardTableRows(cards);
    expect(t).toHaveLength(3);
    expect(t[0]).toEqual({ figure: "Time to fill", unit: "days", value: 31.5, previous: 40, change: "Better than the previous month", target: 30, status: "Misses target", note: "" });
    expect(t[1]).toMatchObject({ change: "Unchanged", target: null, status: "No target" });
    expect(t[2]).toMatchObject({ value: null, change: "No comparison", status: "No figure", note: "No invoice was issued." });
  });
  it("its columns match the keys of its rows", () => {
    expect(CARD_COLUMNS.map((c) => c.key).sort()).toEqual(Object.keys(cardTableRows(cards)[0]).sort());
  });
});

describe("the one-page PDF", () => {
  const rows = SCORECARD_DEFINITIONS.map((d, i) => scorecardRow(d, { value: i + 1, previous: i, target: d.targetable ? 5 : null }));
  const live = { organization: "Acme Ltd", month: "2026-10", frozen: null, rows };
  it("says in words whether the month is live or frozen, and by whom", () => {
    expect(scorecardLines(live).join("\n")).toContain("LIVE");
    const f = scorecardLines({ ...live, frozen: { on: "2026-11-03", by: "Ada HR" } }).join("\n");
    expect(f).toContain("FROZEN on 2026-11-03 by Ada HR");
    expect(f).not.toContain("LIVE");
  });
  it("has one line per figure with the figure's own wording, and the standing note", () => {
    const lines = scorecardLines(live);
    expect(lines.filter((l) => l.includes(" | "))).toHaveLength(10);
    expect(lines.join("\n")).toContain("no proof of what caused it");
    expect(lines.join("\n")).toContain("No person is named");
  });
  it("makes a real one-page PDF", async () => {
    const bytes = await scorecardPdf(live);
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    const { PDFDocument } = await import("pdf-lib");
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });
  it("copes with an unusual company name and a restricted row", async () => {
    const r2 = rows.map((r) => (r.id === "engagement" ? scorecardRow(SCORECARD_DEFINITIONS[9], { value: null, previous: null, restricted: true }) : r));
    const bytes = await scorecardPdf({ ...live, organization: "Ọlá & Sons “Ltd” ₦", rows: r2 });
    expect(bytes.length).toBeGreaterThan(500);
  });
});
