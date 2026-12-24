/**
 * Where every pricing owner has had a hand in a below-target price, two of them approve it in turn (docs/plans/proposal-price-two-approvals.md), so that each one's part is checked by the
 * other. Before this, either could approve it alone with a reason, although the other was there to check it.
 */
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { enableBureau } from "@/server/services/bureau";
import { createLead } from "@/server/services/crm";
import { approveBelowMargin, confirmRateCard, createProposal, getProposal, sendProposal, updateProposal } from "@/server/services/proposals";
import { isolatedOrg, uid } from "../helpers";

async function person(orgId: string, role: Ctx["role"], label: string): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@two.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x" } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

/** Payroll & Compliance at 50 staff is below the 40% target. */
const THIN = { packageKey: "PAYROLL_COMPLIANCE", headcount: 50, termMonths: 12 } as const;
const CHEAPER = { ...THIN, discountPct: 5, discountReason: "Launch offer for this client" } as const;
const REASON = "Strategic client; margin recovers as headcount grows";
// put together at run time: Prisma quotes the calling source in its errors, so a pattern written out here would match itself
const OWN_PRICE_CHECK = new RegExp(["Proposal", "own", "price", "check"].join("_"));
const stored = (id: string) => db.proposal.findUniqueOrThrow({ where: { id } });

/** Two pricing owners and nobody else who can approve. One made the proposal, the other changed its price. */
async function both() {
  const t = await isolatedOrg();
  const founder = await person(t.org.id, "COMPANY_ADMIN", "founder");
  const partner = await person(t.org.id, "COMPANY_ADMIN", "partner");
  const bd = await person(t.org.id, "BUSINESS_DEV", "sales");
  await enableBureau(founder);
  const lead = await createLead(bd, { company: `Guardian ${uid()}${uid()} Ltd`, contactName: "Col. Musa", contactRole: "MD", headcount: 100 } as never);
  const p = await createProposal(founder, lead.id, THIN);
  await updateProposal(partner, p.id, CHEAPER);
  return { t, founder, partner, bd, lead, id: p.id };
}

describe("two owners who have both set a price", () => {
  it("need both approvals: the first leaves it a draft that cannot be sent, the second approves it", async () => {
    const w = await both();
    await confirmRateCard(w.founder, "Checked every price against our costs");
    await approveBelowMargin(w.founder, w.id, REASON);
    expect(await stored(w.id)).toMatchObject({ status: "DRAFT", firstApprovedByUserId: w.founder.userId, approvedByUserId: null });
    await expect(sendProposal(w.bd, w.id)).rejects.toThrow(/approval/);
    await approveBelowMargin(w.partner, w.id, REASON);
    expect(await stored(w.id)).toMatchObject({ status: "APPROVED", approvedByUserId: w.partner.userId, firstApprovedByUserId: w.founder.userId, approvedSingleHolder: false });
    await sendProposal(w.bd, w.id);
  });

  it("do not let the same person approve twice", async () => {
    const w = await both();
    await approveBelowMargin(w.partner, w.id, REASON);
    await expect(approveBelowMargin(w.partner, w.id, REASON)).rejects.toThrow(/already given your approval/);
    expect((await stored(w.id)).status).toBe("DRAFT");
  });

  it("each say why, and both approvals are in the audit log", async () => {
    const w = await both();
    await expect(approveBelowMargin(w.founder, w.id, "ok")).rejects.toThrow(/at least 10/);
    await approveBelowMargin(w.founder, w.id, REASON);
    await approveBelowMargin(w.partner, w.id, "Agreed, with a review in six months");
    const lines = await db.auditLog.findMany({ where: { organizationId: w.t.org.id, action: { startsWith: "PROPOSAL_APPROVE_BELOW_MARGIN" } }, orderBy: { createdAt: "asc" } });
    expect(lines.map((l) => [l.action, l.reason])).toEqual([["PROPOSAL_APPROVE_BELOW_MARGIN_FIRST", REASON], ["PROPOSAL_APPROVE_BELOW_MARGIN", "Agreed, with a review in six months"]]);
  });

  it("start again if the proposal is saved after the first approval", async () => {
    const w = await both();
    await approveBelowMargin(w.founder, w.id, REASON);
    await updateProposal(w.partner, w.id, { ...CHEAPER, headcount: 60 });
    expect((await stored(w.id)).firstApprovedByUserId).toBeNull();
    await approveBelowMargin(w.partner, w.id, REASON);
    expect(await stored(w.id)).toMatchObject({ status: "DRAFT", firstApprovedByUserId: w.partner.userId });
  });

  it("are both refused once there is a third owner who set nothing, who approves outright", async () => {
    const w = await both();
    const third = await person(w.t.org.id, "COMPANY_ADMIN", "third");
    await expect(approveBelowMargin(w.founder, w.id, REASON)).rejects.toThrow(/different person approves/);
    await expect(approveBelowMargin(w.partner, w.id, REASON)).rejects.toThrow(/different person approves/);
    await approveBelowMargin(third, w.id, REASON);
    expect(await stored(w.id)).toMatchObject({ status: "APPROVED", approvedByUserId: third.userId, firstApprovedByUserId: null });
  });

  it("leave one of them able to approve alone, flagged, if the other account is switched off", async () => {
    const w = await both();
    await approveBelowMargin(w.founder, w.id, REASON);
    await db.user.update({ where: { id: w.partner.userId }, data: { active: false } });
    await approveBelowMargin(w.founder, w.id, REASON);
    expect(await stored(w.id)).toMatchObject({ status: "APPROVED", approvedSingleHolder: true });
  });

  it("tells the screen where each of them stands", async () => {
    const w = await both();
    expect((await getProposal(w.founder, w.id)).own).toBe("first");
    await approveBelowMargin(w.founder, w.id, REASON);
    expect((await getProposal(w.founder, w.id)).own).toBe("waiting");
    expect((await getProposal(w.partner, w.id)).own).toBe("second");
  });

  it("is held by the database: one of them alone cannot be written as approved", async () => {
    const w = await both();
    const alone = { status: "APPROVED" as const, approvedByUserId: w.founder.userId, approvedBy: w.founder.name, approvedAt: new Date(), approvalNote: REASON };
    await expect(db.proposal.update({ where: { id: w.id }, data: alone })).rejects.toThrow(OWN_PRICE_CHECK);
    await expect(db.proposal.update({ where: { id: w.id }, data: { ...alone, firstApprovedByUserId: w.founder.userId } })).rejects.toThrow(OWN_PRICE_CHECK);
  });

  it("is frozen with the rest once sent", async () => {
    const w = await both();
    await confirmRateCard(w.founder, "Checked every price against our costs");
    await approveBelowMargin(w.founder, w.id, REASON);
    await approveBelowMargin(w.partner, w.id, REASON);
    await sendProposal(w.bd, w.id);
    await expect(db.proposal.update({ where: { id: w.id }, data: { firstApprovedByUserId: "someone-else" } })).rejects.toThrow(/cannot change/);
  });
});
