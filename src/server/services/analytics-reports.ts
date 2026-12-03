/**
 * HR analytics, PIECE A7: the analytics downloads. The scorecard, and each analytics page's cards (Executive dashboard, Recruitment, Productivity, Workforce cost and HR investment), as report tables for the
 * existing report download (Excel and CSV; the scorecard also as PDF). Nothing is worked out again: the tables are the pages' own figures. They need `analytics.view`; the download route also needs two-factor
 * sign-in where the role requires it and records every download in the audit log (the format, the month and the number of rows).
 */
import type { Ctx } from "@/lib/auth/context";
import { iso } from "@/lib/dates";
import { defaultMonth, parseMonth } from "@/lib/hr-metrics";
import { CARD_COLUMNS, SCORECARD_COLUMNS, cardTableRows, scorecardTableRows, type CardLike } from "@/lib/scorecard";
import type { Report } from "@/server/report-registry";
import { assertCan, BusinessError } from "./_base";
import { todayUtc } from "./hr-policy";
import { executiveDashboard } from "./hr-metrics";
import { recruitmentReport } from "./recruitment-analytics";
import { productivityReport } from "./productivity";
import { hrInvestmentReport } from "./hr-investment";
import { scorecard } from "./scorecard";

export const ANALYTICS_REPORT_TYPES = ["analytics-scorecard", "analytics-executive", "analytics-recruitment", "analytics-productivity", "analytics-hr-investment"] as const;
export type AnalyticsReportType = (typeof ANALYTICS_REPORT_TYPES)[number];
export const isAnalyticsReport = (t: string): t is AnalyticsReportType => (ANALYTICS_REPORT_TYPES as readonly string[]).includes(t);

const base = { usesRun: false, filters: [] as Report["filters"] };

export async function analyticsReport(ctx: Ctx, type: AnalyticsReportType, p: { month?: string }): Promise<Report> {
  assertCan(ctx, "analytics.view");
  const month = p.month ? parseMonth(p.month) : defaultMonth(todayUtc());
  if (!month) throw new BusinessError("That month isn't valid. Use the form 2026-10.");
  const today = iso(todayUtc());
  const cardsReport = (title: string, description: string, cards: readonly CardLike[]): Report => ({ ...base, title: `${title}, ${month}`, description, columns: CARD_COLUMNS, rows: cardTableRows(cards), period: month });
  switch (type) {
    case "analytics-scorecard": {
      const view = await scorecard(ctx, month, today);
      return {
        ...base,
        title: `HR scorecard, ${month}${view.frozen ? " (frozen)" : ""}`,
        description: view.frozen ? `Frozen on ${view.frozen.at.slice(0, 10)} by ${view.frozen.by}: the figures are kept exactly as they were.` : "Live: worked out now from the records. A later correction can change these figures.",
        columns: SCORECARD_COLUMNS,
        rows: scorecardTableRows(view.rows, view.frozen !== null),
        period: month,
        scorecardView: view,
      };
    }
    case "analytics-executive":
      return cardsReport("Executive dashboard", "Headcount, staff turnover, workforce cost and invoiced revenue, as on the Executive dashboard.", (await executiveDashboard(ctx, month)).cards as CardLike[]);
    case "analytics-recruitment":
      return cardsReport("Recruitment analytics", "Time to fill, time to hire, cost per hire and offer acceptance, with their targets.", (await recruitmentReport(ctx, month, today)).cards as CardLike[]);
    case "analytics-productivity":
      // without the sickness detail: a download reads no sickness record
      return cardsReport("Productivity", "Post coverage, shift fulfilment, attendance, absenteeism, overtime and revenue per head, with their targets. No sickness detail.", (await productivityReport(ctx, month, today, { sickness: false, trendMonths: 2 })).cards as CardLike[]);
    case "analytics-hr-investment":
      return cardsReport("Workforce cost and HR investment", "HR investment, per employee and as a share of workforce cost.", (await hrInvestmentReport(ctx, month, today)).cards as CardLike[]);
  }
}
