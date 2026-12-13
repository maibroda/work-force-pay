import { describe, expect, it } from "vitest";
import { MAX_REVIEW_COMMENT, REVIEW_OUTCOMES, reviewCommentProblem, summariseFindings } from "@/lib/payroll/review-record";

/** Payroll controls phase 2, piece P4 (docs/plans/payroll-controls-phase2-plan.md, requirement 4c): the documented review. Pure rules only; no database. */
describe("the review outcomes", () => {
  it("are exactly passed and returned", () => {
    expect([...REVIEW_OUTCOMES]).toEqual(["PASSED", "RETURNED"]);
  });
});

describe("the reviewer's comments", () => {
  it("may be left out when a payroll passes, and are trimmed", () => {
    expect(reviewCommentProblem("PASSED", undefined)).toBeNull();
    expect(reviewCommentProblem("PASSED", "   ")).toBeNull();
    expect(reviewCommentProblem("PASSED", "Checked against last month.")).toBeNull();
  });

  it("are required when a payroll is returned: a return without a reason helps nobody", () => {
    expect(reviewCommentProblem("RETURNED", "")).toMatch(/reason/i);
    expect(reviewCommentProblem("RETURNED", "   ")).toMatch(/reason/i);
    expect(reviewCommentProblem("RETURNED", undefined)).toMatch(/reason/i);
    expect(reviewCommentProblem("RETURNED", "Two allowances look doubled.")).toBeNull();
  });

  it("stop at a fixed length", () => {
    expect(reviewCommentProblem("PASSED", "x".repeat(MAX_REVIEW_COMMENT))).toBeNull();
    expect(reviewCommentProblem("PASSED", "x".repeat(MAX_REVIEW_COMMENT + 1))).toMatch(new RegExp(String(MAX_REVIEW_COMMENT)));
  });
});

describe("the note is required when findings are still open (founder decision, 2026-12-13)", () => {
  it("is optional when nothing is open", () => {
    expect(reviewCommentProblem("PASSED", "", 0)).toBeNull();
    expect(reviewCommentProblem("PASSED", undefined, 0)).toBeNull();
  });

  it("is required when one or more findings are open, and says what it must explain", () => {
    for (const open of [1, 2, 7]) {
      for (const note of ["", "   ", undefined]) {
        const problem = reviewCommentProblem("PASSED", note, open);
        expect(problem, `${open} open, note ${JSON.stringify(note)}`).toMatch(/still open/i);
        expect(problem).toMatch(/why/i);
        expect(problem).toMatch(/actions or risks/i);
      }
    }
    expect(reviewCommentProblem("PASSED", "Two warnings accepted: payroll officer to confirm by Friday.", 2)).toBeNull();
  });

  it("counts the findings in the message", () => {
    expect(reviewCommentProblem("PASSED", "", 1)).toMatch(/1 finding is/);
    expect(reviewCommentProblem("PASSED", "", 3)).toMatch(/3 findings are/);
  });

  it("does not change how a return works (a reason is always required)", () => {
    expect(reviewCommentProblem("RETURNED", "", 2)).toMatch(/reason/i);
    expect(reviewCommentProblem("RETURNED", "Fix the allowances.", 2)).toBeNull();
  });
});

describe("what is recorded about the findings still open at review", () => {
  const issue = (over: Record<string, unknown>) => ({ id: "i1", category: "SALARY", severity: "WARNING", code: "SAL_JUMP", message: "Ada Invented earns 40% more than last month", employeeId: "e1", resolved: false, overridden: false, ...over });

  it("keeps only the finding's id, category, severity and code, never its message or the employee", () => {
    const out = summariseFindings([issue({})]);
    expect(out).toEqual([{ issueId: "i1", category: "SALARY", severity: "WARNING", code: "SAL_JUMP" }]);
    expect(JSON.stringify(out)).not.toMatch(/Ada|e1|40%/);
  });

  it("leaves out findings that are resolved or overridden, and puts the most serious first", () => {
    const out = summariseFindings([
      issue({ id: "a", severity: "INFO" }),
      issue({ id: "b", resolved: true }),
      issue({ id: "c", overridden: true, severity: "CRITICAL" }),
      issue({ id: "d", severity: "CRITICAL" }),
      issue({ id: "e", severity: "WARNING" }),
    ]);
    expect(out.map((f) => f.issueId)).toEqual(["d", "e", "a"]);
  });

  it("is empty when nothing is open", () => {
    expect(summariseFindings([])).toEqual([]);
  });
});
