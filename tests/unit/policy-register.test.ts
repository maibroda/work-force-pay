import { describe, expect, it } from "vitest";
import { POLICY_DEFINITIONS, POLICY_REFS, validateReview, type ReviewInput } from "@/lib/policy-register";

/**
 * Legal governance, PIECE G1 (docs/plans/legal-governance-plan.md): the seven policies P1 to P7 of the legal and payroll-tax review register, and the rules a recorded review must meet. The review record is the adviser's, entered by an authorised
 * person with the adviser's evidence: these tests pin what counts as a complete record. A review is never invented by the software. Everything here is invented.
 */
const TODAY = "2026-12-02";
const complete = (over: Partial<ReviewInput> = {}): ReviewInput => ({
  outcome: "APPROVED_AS_BUILT",
  reviewerName: "A. Adviser",
  reviewerFirm: "Example Advisers LLP",
  reviewerCapacity: "Employment law adviser",
  submittedOn: "2026-11-30",
  reviewedOn: "2026-12-01",
  approvedWording: "The approved wording of the policy.",
  requiredAmendments: "",
  evidence: [{ title: "Advice letter", reference: "Letter of 1 December 2026, ref EX-1" }],
  ...over,
});

describe("the seven policies", () => {
  it("are P1 to P7, in order, each with a name, a category, what it governs and a summary", () => {
    expect(POLICY_REFS).toEqual(["P1", "P2", "P3", "P4", "P5", "P6", "P7"]);
    expect(POLICY_DEFINITIONS.map((p) => p.ref)).toEqual([...POLICY_REFS]);
    expect(new Set(POLICY_DEFINITIONS.map((p) => p.name)).size).toBe(7);
    for (const p of POLICY_DEFINITIONS) {
      expect(p.name.length).toBeGreaterThan(5);
      expect(p.category.length).toBeGreaterThan(2);
      expect(p.governs.length).toBeGreaterThan(0);
      expect(p.summary.length).toBeGreaterThan(20);
    }
  });

  it("never describe a policy as legally approved", () => {
    for (const p of POLICY_DEFINITIONS) expect(`${p.name} ${p.summary}`).not.toMatch(/legally approved|statutory requirement|compliant with/i);
  });
});

describe("what a recorded review needs", () => {
  it("a complete review of each approving outcome has no problems", () => {
    expect(validateReview(complete(), TODAY)).toEqual([]);
    expect(validateReview(complete({ outcome: "APPROVED_WITH_AMENDMENTS", requiredAmendments: "Change the wait to six months." }), TODAY)).toEqual([]);
    expect(validateReview(complete({ outcome: "CONFLICT", approvedWording: "", requiredAmendments: "The five days are below the minimum: raise them." }), TODAY)).toEqual([]);
  });

  it("OUTSTANDING can never be recorded: it is only the state before a review", () => {
    expect(validateReview(complete({ outcome: "OUTSTANDING" }), TODAY).join(" ")).toMatch(/outstanding/i);
  });

  it("needs the reviewer, their firm and capacity, both dates, and at least one piece of evidence", () => {
    const problems = validateReview(complete({ reviewerName: "", reviewerFirm: " ", reviewerCapacity: "", submittedOn: "", reviewedOn: "", evidence: [] }), TODAY).join(" | ");
    for (const w of [/reviewer's name/i, /firm/i, /capacity/i, /submitted/i, /reviewed/i, /evidence/i]) expect(problems).toMatch(w);
  });

  it("each piece of evidence needs a title and a reference", () => {
    expect(validateReview(complete({ evidence: [{ title: "", reference: "x" }] }), TODAY).join(" ")).toMatch(/evidence/i);
    expect(validateReview(complete({ evidence: [{ title: "Letter", reference: "" }] }), TODAY).join(" ")).toMatch(/evidence/i);
  });

  it("approved wording is needed for both approving outcomes, and amendments for approved-with-amendments and conflict", () => {
    expect(validateReview(complete({ approvedWording: "" }), TODAY).join(" ")).toMatch(/approved wording/i);
    expect(validateReview(complete({ outcome: "APPROVED_WITH_AMENDMENTS", requiredAmendments: "" }), TODAY).join(" ")).toMatch(/amendments/i);
    expect(validateReview(complete({ outcome: "APPROVED_WITH_AMENDMENTS", approvedWording: "", requiredAmendments: "x change" }), TODAY).join(" ")).toMatch(/approved wording/i);
    expect(validateReview(complete({ outcome: "CONFLICT", approvedWording: "", requiredAmendments: "" }), TODAY).join(" ")).toMatch(/amendments|findings/i);
  });

  it("the dates must be real, the review cannot be before it was submitted, and neither can be in the future", () => {
    expect(validateReview(complete({ reviewedOn: "2026-11-29" }), TODAY).join(" ")).toMatch(/before/i);
    expect(validateReview(complete({ reviewedOn: "2027-01-01" }), TODAY).join(" ")).toMatch(/future/i);
    expect(validateReview(complete({ submittedOn: "2027-01-01", reviewedOn: "2027-01-02" }), TODAY).join(" ")).toMatch(/future/i);
    expect(validateReview(complete({ reviewedOn: "yesterday" }), TODAY).join(" ")).toMatch(/date/i);
  });
});
