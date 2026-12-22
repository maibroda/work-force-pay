import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SURVEY_PRIVACY } from "@/lib/survey-scale";
import { MIN_GROUP } from "@/lib/welfare";

/**
 * The survey screens say what is true (founder, 2026-12-22): answers are CONFIDENTIAL, not anonymous. The application never ties an answer to a person, but someone with direct access to the database
 * could, so no screen may promise that nobody can.
 */
const SCREENS = [
  "app/(app)/hr/surveys/page.tsx",
  "app/(app)/hr/surveys/[id]/page.tsx",
  "app/(app)/me/surveys/page.tsx",
  "app/(auth)/survey/[id]/public-survey-form.tsx",
  "app/(auth)/survey/[id]/page.tsx",
  "app/actions/survey.ts",
];
const read = (file: string) => readFileSync(join(__dirname, "../../src", file), "utf8");
const OVERCLAIMS = /\bare anonymous\b|anonymous by design|nobody can (tell|list)|cannot see who took part|separated from your answers/i;

describe("survey screens do not promise anonymity", () => {
  it.each(SCREENS)("%s", (file) => {
    expect(read(file).match(OVERCLAIMS)?.[0] ?? null).toBeNull();
  });

  it("says confidential, without a name, from how many answers, and that comments appear as typed", () => {
    expect(SURVEY_PRIVACY).toMatch(/^Confidential\b/);
    expect(SURVEY_PRIVACY).toContain("without your name");
    expect(SURVEY_PRIVACY).toContain(`at least ${MIN_GROUP} people`);
    expect(SURVEY_PRIVACY).toContain("comments appear as you typed them");
  });

  it("is the same sentence before answering, after answering and in My surveys", () => {
    for (const file of ["app/(app)/me/surveys/page.tsx", "app/(auth)/survey/[id]/public-survey-form.tsx", "app/actions/survey.ts"]) expect(read(file)).toContain("SURVEY_PRIVACY");
  });
});
