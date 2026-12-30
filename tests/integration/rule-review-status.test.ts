import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { enableBureau } from "@/server/services/bureau";
import { proposeRelease, verifyRelease } from "@/server/services/rule-library";
import { copyStatutoryRules, createPensionRule } from "@/server/services/statutory";
import * as verification from "@/server/services/statutory-verification";
import { isolatedOrg, uid } from "../helpers";

/**
 * docs/plans/unverified-rule-label.md, part 1: every statutory rule version says whether HR and Finance have signed exactly what it holds,
 * or that it is "Awaiting Professional Review". It uses the same fingerprint as the payroll gate. Invented data only.
 */
/** HR and Finance sign the bureau's three rules. Signed is enough: nothing is published, so no client is needed yet. */
async function sign(staff: { officer: Ctx; hr: Ctx; reviewer: Ctx }, orgId: string) {
  const where = { organizationId: orgId };
  const rules = [["TAX", await db.taxRule.findFirstOrThrow({ where })], ["PENSION", await db.pensionRule.findFirstOrThrow({ where })], ["EMPLOYER_COST", await db.employerCostRule.findFirstOrThrow({ where })]] as const;
  for (const [kind, rule] of rules) {
    const release = await proposeRelease(staff.officer, { kind, ruleId: rule.id, summary: "Invented change for a test", jurisdiction: "Test jurisdiction", category: "All employees", source: "Invented source for a test" } as never);
    await verifyRelease(staff.hr, release.id, "Checked for the test");
    await verifyRelease(staff.reviewer, release.id, "Agrees, for the test");
  }
}

const AWAITING = "Awaiting Professional Review";
type Row = { kind: "TAX" | "PENSION" | "EMPLOYER_COST" | "MINIMUM_WAGE" | "NHF_RATE"; id: string; version: string; verified: boolean; label: string; signedBy: Array<{ slot: string; name: string }> };
// not built yet: the cast goes when it is
const statuses = (by: Ctx) => (verification as unknown as { ruleReviewStatuses: (c: Ctx) => Promise<Row[]> }).ruleReviewStatuses(by);

async function company() {
  const t = await isolatedOrg();
  const staff = { founder: t.ctx("COMPANY_ADMIN"), officer: t.ctx("PAYROLL_ADMIN"), reviewer: t.ctx("FINANCE"), hr: t.ctx("HR_ADMIN") };
  for (const c of Object.values(staff)) await db.user.create({ data: { id: c.userId, organizationId: t.org.id, email: c.email, name: c.name, role: c.role, passwordHash: "x" } });
  const dss = await db.organization.findUniqueOrThrow({ where: { code: "DSS" } });
  await db.$transaction((tx) => copyStatutoryRules(tx, dss.id, t.org.id));
  return { t, staff };
}
const ofKind = (rows: Row[], kind: Row["kind"]) => rows.filter((r) => r.kind === kind);

describe("the review status shown on a statutory rule", () => {
  it("says Awaiting Professional Review for every version nobody has signed", async () => {
    const { staff } = await company();
    const rows = await statuses(staff.founder);
    for (const kind of ["TAX", "PENSION", "EMPLOYER_COST"] as const) {
      expect(ofKind(rows, kind).length).toBeGreaterThan(0);
      expect(ofKind(rows, kind).every((r) => !r.verified && r.label === AWAITING && r.signedBy.length === 0)).toBe(true);
    }
  }, 120_000);

  it("says Verified, with who signed, once HR and Finance have signed exactly what the rule holds", async () => {
    const { t, staff } = await company();
    await enableBureau(staff.founder);
    await sign(staff, t.org.id);
    const [pension] = ofKind(await statuses(staff.founder), "PENSION");
    expect(pension).toMatchObject({ verified: true, label: "Verified" });
    expect(pension.signedBy.map((s) => s.slot).sort()).toEqual(["FINANCE", "HR"]);
  }, 300_000);

  it("goes back to awaiting for a new version, and for a signed rule that was changed afterwards", async () => {
    const { t, staff } = await company();
    await enableBureau(staff.founder);
    await sign(staff, t.org.id);
    const added = await createPensionRule(staff.founder, { version: `T-${uid()}`, employeeRate: 8, employerRate: 11, pensionableCodes: ["BASIC"], effectiveFrom: "2027-01-01" });
    const signed = await db.pensionRule.findFirstOrThrow({ where: { organizationId: t.org.id, id: { not: added.id } } });
    const read = async () => new Map(ofKind(await statuses(staff.founder), "PENSION").map((r) => [r.id, r.label]));
    // ending the old version on a date does not change what it does, so it stays signed
    expect((await read()).get(signed.id)).toBe("Verified");
    expect((await read()).get(added.id)).toBe(AWAITING);
    await db.pensionRule.update({ where: { id: signed.id }, data: { employerRate: 12 } });
    expect((await read()).get(signed.id)).toBe(AWAITING);
  }, 300_000);

  it("shows the NHF rate as awaiting review, because nothing signs it yet", async () => {
    const { staff } = await company();
    const nhf = ofKind(await statuses(staff.founder), "NHF_RATE");
    expect(nhf.length).toBeGreaterThan(0);
    expect(nhf.every((r) => r.label === AWAITING)).toBe(true);
  }, 120_000);

  it("shows a company only its own rules, to someone allowed to see payroll", async () => {
    const a = await company();
    const b = await company();
    const mine = new Set((await statuses(a.staff.founder)).map((r) => r.id));
    expect((await statuses(b.staff.founder)).some((r) => mine.has(r.id))).toBe(false);
    await expect(statuses(a.t.ctx("EMPLOYEE"))).rejects.toThrow(/permission|not allowed/i);
  }, 120_000);
});
