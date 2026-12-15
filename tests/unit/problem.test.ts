import { describe, expect, it } from "vitest";
import { ALREADY_EXISTS, INPUT_INVALID, PERMISSION_DENIED, UNEXPECTED, classifyMessage, problemFor, type Problem } from "@/lib/problem";

const code = (m: string) => classifyMessage(m)?.code ?? null;

describe("the common wordings become named problems", () => {
  it.each([
    ["Employee not found.", "NOT_FOUND"],
    ["Payroll period not found.", "NOT_FOUND"],
    ["Document type not found", "NOT_FOUND"],
    ["That request has already been decided.", "ALREADY_DECIDED"],
    ["Already decided.", "ALREADY_DECIDED"],
    ["This request is already approved.", "ALREADY_DONE"],
    ["This candidate is already hired.", "ALREADY_DONE"],
    ["This run is already executed.", "ALREADY_DONE"],
    ["This request is closed.", "NO_LONGER_OPEN"],
    ["This invoice was cancelled.", "NO_LONGER_OPEN"],
    ["Give a reason.", "REASON_REQUIRED"],
    ["Give a reason for rejecting it.", "REASON_REQUIRED"],
    ["Enter the employee number.", "FIELD_REQUIRED"],
    ["That month isn't valid. Use the form 2087-07.", "DATE_INVALID"],
    ["Effective from must be a valid date (YYYY-MM-DD).", "DATE_INVALID"],
    ["The end date cannot be before the start date.", "DATE_ORDER"],
    ["The amount must be above zero.", "AMOUNT_INVALID"],
    ["You made this proposal: someone else has to approve it.", "SEPARATION_OF_DUTIES"],
    ["You can't evaluate your own training.", "SEPARATION_OF_DUTIES"],
    ["You can withdraw only your own proposals.", "OWN_ONLY"],
    ["That person is not an active user of this organization.", "PERSON_NOT_ACTIVE"],
    ["Aisha has already left — kit can't be issued to them.", "PERSON_NOT_ACTIVE"],
    ["There is already a criterion called \"Punctuality\".", "NAME_IN_USE"],
    ["This lock has already been released.", "ALREADY_DONE"],
    ["This line is already matched — unmatch it first.", "ALREADY_DONE"],
    ["This employee is no longer active, so they can't be added.", "PERSON_NOT_ACTIVE"],
  ])("%s → %s", (m, c) => expect(code(m)).toBe(c));

  it("names the thing that was not found in the title", () => {
    expect(classifyMessage("Employee category not found.")).toMatchObject({ code: "NOT_FOUND", title: "Employee category not found" });
  });
  it("leaves a message it does not recognise alone, so it is shown as plain text as before", () => {
    expect(classifyMessage("Payroll for May 2087 cannot start: 1 of the 4 rule books it needs is not in place.")).toBeNull();
    expect(classifyMessage("")).toBeNull();
  });
  it.each(["Write the resolution: what was checked and why the finding is closed.", "The ledger changed while the period was being closed. Nothing has been posted."])("an instruction or a story that merely mentions closing is not a closed record: %s", (m) => {
    expect(code(m)).not.toBe("NO_LONGER_OPEN");
  });
  it.each(["This file could not be read: it may have been altered.", "This handover has been changed since it was sent. Ask Sales to send it again.", "Only a handover that has been sent can be returned.", "That access is not active."])("is not mistaken for something it is not: %s", (m) => {
    expect(classifyMessage(m)).toBeNull();
  });
  it("a closed thing is reported as closed, not as merely 'already done'", () => {
    expect(code("This cycle has been closed.")).toBe("NO_LONGER_OPEN");
  });
  it("a long, specific message is left as it is: its own wording says more than a generic cause could", () => {
    const long = "This payroll has already been tied out, so there is nothing left to change here until the difference of 1,200.00 has been explained.";
    expect(long.length).toBeGreaterThan(110);
    expect(classifyMessage(long)).toBeNull();
  });
  it("a decided request is not also reported as merely 'already done'", () => {
    expect(code("This request has already been decided or cancelled.")).toBe("ALREADY_DECIDED");
  });
});

describe("every problem is complete and honest", () => {
  const samples = ["Employee not found.", "Already decided.", "This run is already executed.", "This request is closed.", "Give a reason.", "Enter the name.", "That date isn't valid.", "The end date cannot be before the start date.", "The amount must be above zero.", "someone else has to approve it", "only your own proposals", "That person is not an active user."];
  const all: Problem[] = [...samples.map((s) => classifyMessage(s)!), PERMISSION_DENIED, INPUT_INVALID, ALREADY_EXISTS, UNEXPECTED];
  it("has a code, a title, a cause and a next step, and codes are upper-case words", () => {
    for (const p of all) {
      expect(p.code).toMatch(/^[A-Z_]+$/);
      expect(p.title.length).toBeGreaterThan(3);
      expect(p.cause?.length ?? 0).toBeGreaterThan(10);
      expect(p.nextStep?.length ?? 0).toBeGreaterThan(10);
    }
  });
  it("only a temporary fault says 'try again'; a refusal that will repeat does not", () => {
    expect(UNEXPECTED.retry).toBe(true);
    for (const p of all.filter((x) => x.code !== "UNEXPECTED")) expect(p.retry).toBe(false);
  });
  it("never claims to know about another company's data, or exposes how the system found it", () => {
    for (const p of all) expect(`${p.cause} ${p.nextStep}`).not.toMatch(/another (company|organi[sz]ation)|tenant|exists elsewhere/i);
  });
  it("the permission message does not say anything was done", () => {
    expect(PERMISSION_DENIED.nextStep).toMatch(/Nothing was changed/);
  });
});

describe("an explicit problem always wins over the wording", () => {
  it("returns the one thrown with the error, else the classification, else null", () => {
    const own: Problem = { code: "MINE", title: "Mine" };
    expect(problemFor("Employee not found.", own)).toBe(own);
    expect(problemFor("Employee not found.")?.code).toBe("NOT_FOUND");
    expect(problemFor("Some unusual message")).toBeNull();
  });
});
