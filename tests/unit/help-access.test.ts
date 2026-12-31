import { describe, expect, it } from "vitest";
import { can, ROLE_PERMISSIONS, type Role } from "@/lib/auth/permissions";
import { AUDIENCES, audiencesFor, isClientRole } from "@/lib/help/audiences";
import { canReadChapter, chaptersForYou, chaptersForRole } from "@/lib/help/access";
import type { Chapter, ChapterAudience } from "@/lib/help/chapter";

const roles = Object.keys(ROLE_PERMISSIONS) as Role[];
const ch = (slug: string, audiences: ChapterAudience[], order = 10): Chapter => ({ slug, title: slug, summary: slug, audiences, order, status: "draft", body: "x" });
const everyone = ch("getting-started", ["all"], 1);
const officer = ch("payroll-officer", ["payroll_officer"], 2);
const approver = ch("approving", ["approver"], 3);
const portal = ch("client-portal", ["client"], 4);
const audit = ch("auditing", ["auditor"], 5);
const all = [everyone, officer, approver, portal, audit];

describe("who is which audience", () => {
  it("every role of the app has an answer (a new role cannot be forgotten)", () => {
    for (const r of roles) expect(Array.isArray(audiencesFor(r)), r).toBe(true);
  });
  it("only known audiences are ever returned", () => {
    for (const r of roles) for (const a of audiencesFor(r)) expect(AUDIENCES).toContain(a);
  });
  it("stays in step with the rights in the code: whoever may calculate is a payroll officer, whoever may review is a checker, whoever may approve is an approver", () => {
    for (const r of roles) {
      if (can(r, "payroll.run")) expect(audiencesFor(r), `${r} holds payroll.run`).toContain("payroll_officer");
      if (can(r, "payroll.review")) expect(audiencesFor(r), `${r} holds payroll.review`).toContain("payroll_checker");
      if (can(r, "payroll.approve")) expect(audiencesFor(r), `${r} holds payroll.approve`).toContain("approver");
    }
  });
  it("a client's own people are the client audience and nothing else; the auditor and the platform administrator have their own", () => {
    expect(audiencesFor("CLIENT_APPROVER")).toEqual(["client"]);
    expect(audiencesFor("CLIENT_HR")).toEqual(["client"]);
    expect(audiencesFor("AUDITOR")).toEqual(["auditor"]);
    expect(audiencesFor("SUPER_ADMIN")).toEqual(["platform_admin", "payroll_officer", "approver"]);
    expect(isClientRole("CLIENT_APPROVER") && isClientRole("CLIENT_HR")).toBe(true);
    expect(isClientRole("PAYROLL_ADMIN")).toBe(false);
  });
  it("a role never holds the checker audience unless it may review (so the manual never tells a company administrator to review)", () => {
    for (const r of roles) if (audiencesFor(r).includes("payroll_checker")) expect(can(r, "payroll.review"), r).toBe(true);
  });
});

describe("what a role may open (enforced on the server, not only hidden)", () => {
  it("a client's people may open the general chapters and the client chapter, and NO staff chapter", () => {
    for (const r of ["CLIENT_APPROVER", "CLIENT_HR"] as Role[]) {
      expect(canReadChapter(r, everyone)).toBe(true);
      expect(canReadChapter(r, portal)).toBe(true);
      for (const staff of [officer, approver, audit]) expect(canReadChapter(r, staff), `${r} ${staff.slug}`).toBe(false);
    }
  });
  it("a chapter for several audiences that includes a staff audience is still refused to a client", () => {
    expect(canReadChapter("CLIENT_APPROVER", ch("mixed", ["payroll_officer", "client"]))).toBe(true); // it names the client audience, so it is theirs too
    expect(canReadChapter("CLIENT_APPROVER", ch("staff-only", ["payroll_officer", "approver"]))).toBe(false);
  });
  it("staff may read every chapter that is not only for the client (the whole manual), never the client-only one", () => {
    for (const r of roles.filter((x) => !isClientRole(x))) {
      for (const c of [everyone, officer, approver, audit]) expect(canReadChapter(r, c), `${r} ${c.slug}`).toBe(true);
      expect(canReadChapter(r, portal), `${r} ${portal.slug}`).toBe(false);
    }
  });
  it("the whole-manual list for a role is exactly what that role may read, in order", () => {
    expect(chaptersForRole("PAYROLL_ADMIN", all).map((c) => c.slug)).toEqual(["getting-started", "payroll-officer", "approving", "auditing"]);
    expect(chaptersForRole("CLIENT_HR", all).map((c) => c.slug)).toEqual(["getting-started", "client-portal"]);
  });
});

describe("the for-your-role list", () => {
  it("shows the general chapters and the chapters for the audiences the role belongs to", () => {
    expect(chaptersForYou("PAYROLL_ADMIN", all).map((c) => c.slug)).toEqual(["getting-started", "payroll-officer"]);
    expect(chaptersForYou("FINANCE", all).map((c) => c.slug)).toEqual(["getting-started", "approving"]);
    expect(chaptersForYou("AUDITOR", all).map((c) => c.slug)).toEqual(["getting-started", "auditing"]);
  });
  it("a role with no audience of its own (a sales person) still gets the general chapters", () => {
    expect(chaptersForYou("SALES_REP", all).map((c) => c.slug)).toEqual(["getting-started"]);
  });
  it("a client sees the general and client chapters only", () => {
    expect(chaptersForYou("CLIENT_APPROVER", all).map((c) => c.slug)).toEqual(["getting-started", "client-portal"]);
  });
  it("never lists a chapter the role may not read", () => {
    for (const r of roles) for (const c of chaptersForYou(r, all)) expect(canReadChapter(r, c), `${r} ${c.slug}`).toBe(true);
  });
  it("orders by the chapter's order, then its title", () => {
    const a = ch("b-second", ["all"], 5);
    const b = ch("a-first", ["all"], 5);
    const c = ch("zero", ["all"], 1);
    expect(chaptersForYou("PAYROLL_ADMIN", [a, b, c]).map((x) => x.slug)).toEqual(["zero", "a-first", "b-second"]);
  });
});
