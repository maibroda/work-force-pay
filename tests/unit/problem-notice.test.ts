import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProblemNotice } from "@/components/problem-notice";

/** What a person reads when something is refused (structured errors). Plain text and one link. */
const html = (message: string, problem?: Parameters<typeof ProblemNotice>[0]["problem"], compact = false) => renderToStaticMarkup(createElement(ProblemNotice, { message, problem, compact }));

describe("the notice a person reads", () => {
  it("is just the old message when nothing more is known", () => {
    expect(html("Something particular.")).toBe("<span>Something particular.</span>");
  });
  it("shows title, message, why, what to do and a link to the fixing screen", () => {
    const out = html("No payroll rule is configured for this payroll date.", { code: "X", title: "No payroll rule covers this payroll date", cause: "Nothing is in force on the last day.", nextStep: "Add one.", fixPath: "/settings/payroll-rules", fixLabel: "Open Payroll rules" });
    expect(out).toContain("No payroll rule covers this payroll date");
    expect(out).toContain("No payroll rule is configured for this payroll date.");
    expect(out).toContain("Why: Nothing is in force on the last day.");
    expect(out).toContain("What to do: Add one.");
    expect(out).toMatch(/<a [^>]*href="\/settings\/payroll-rules"[^>]*>Open Payroll rules<\/a>/);
  });
  it("shows no link when there is no screen to send them to", () => {
    expect(html("Employee not found.", { code: "NOT_FOUND", title: "Employee not found", cause: "It may have been removed.", nextStep: "Refresh." })).not.toContain("<a ");
  });
  it("shows the catalog reference when the problem has one, and nothing when it has none", () => {
    expect(html("m", { code: "X", ref: "PAY-001", title: "T" })).toContain("Reference: PAY-001");
    expect(html("m", { code: "X", title: "T" })).not.toContain("Reference");
  });
  it("the compact form (a toast) keeps the title, the message and the link but not the long explanation", () => {
    const out = html("m", { code: "X", title: "T", cause: "long cause", nextStep: "long step", fixPath: "/a", fixLabel: "Go" }, true);
    expect(out).toContain("T");
    expect(out).toContain(">Go<");
    expect(out).not.toMatch(/Why:|What to do:/);
  });
});
