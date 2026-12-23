/**
 * A price below the target margin is approved by someone who did not set it (docs/plans/proposal-price-second-person.md). "Set it" means made the proposal, or changed its price or
 * terms. A pricing owner who is the only person able to approve may still do so, with a written reason of at least 20 characters, and the proposal is flagged.
 */
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { enableBureau } from "@/server/services/bureau";
import { createLead } from "@/server/services/crm";
import { approveBelowMargin, confirmRateCard, createProposal, reviseProposal, sendProposal, updateProposal } from "@/server/services/proposals";
import { isolatedOrg, uid } from "../helpers";

async function person(orgId: string, role: Ctx["role"], label: string, active = true): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@price.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x", active } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

/** A bureau with ONE pricing owner (the founder) and a sales person, who cannot approve prices. */
async function world() {
  const t = await isolatedOrg();
  const founder = await person(t.org.id, "COMPANY_ADMIN", "founder");
  const bd = await person(t.org.id, "BUSINESS_DEV", "sales");
  await enableBureau(founder);
  const lead = await createLead(bd, { company: `Guardian ${uid()}${uid()} Ltd`, contactName: "Col. Musa", contactRole: "MD", headcount: 100 } as never);
  const partner = () => person(t.org.id, "COMPANY_ADMIN", "partner");
  return { t, founder, bd, lead, partner };
}

/** Payroll & Compliance at 50 staff: fee ₦125,000 against a cost of ₦105,000, a 16% margin, below the 40% target. */
const THIN = { packageKey: "PAYROLL_COMPLIANCE", headcount: 50, termMonths: 12 } as const;
const CHEAPER = { ...THIN, discountPct: 5, discountReason: "Launch offer for this client" } as const;
const REASON = "Strategic client; margin recovers as headcount grows";
const stored = (id: string) => db.proposal.findUniqueOrThrow({ where: { id } });
const DIFFERENT = /different person approves/;

describe("the person who set a price does not approve it", () => {
  it("refuses the pricing owner who made the proposal while another could approve, and lets that other person approve it", async () => {
    const w = await world();
    const partner = await w.partner();
    const p = await createProposal(w.founder, w.lead.id, THIN);
    await expect(approveBelowMargin(w.founder, p.id, REASON)).rejects.toThrow(DIFFERENT);
    expect((await stored(p.id)).status).toBe("DRAFT");
    await approveBelowMargin(partner, p.id, REASON);
    expect(await stored(p.id)).toMatchObject({ status: "APPROVED", approvedByUserId: partner.userId, approvedSingleHolder: false });
  });

  it("refuses the owner who changed the price of somebody else's proposal", async () => {
    const w = await world();
    await w.partner();
    const p = await createProposal(w.bd, w.lead.id, THIN);
    await updateProposal(w.founder, p.id, CHEAPER);
    await expect(approveBelowMargin(w.founder, p.id, REASON)).rejects.toThrow(DIFFERENT);
  });

  it("is not freed by somebody else saving the same terms again", async () => {
    const w = await world();
    await w.partner();
    const p = await createProposal(w.bd, w.lead.id, THIN);
    await updateProposal(w.founder, p.id, CHEAPER);
    await updateProposal(w.bd, p.id, CHEAPER);
    await expect(approveBelowMargin(w.founder, p.id, REASON)).rejects.toThrow(DIFFERENT);
  });

  it("still lets an owner approve a price that sales set, even after saving it unchanged, with nothing flagged", async () => {
    const w = await world();
    await w.partner();
    const p = await createProposal(w.bd, w.lead.id, THIN);
    await updateProposal(w.founder, p.id, THIN);
    await approveBelowMargin(w.founder, p.id, REASON);
    expect(await stored(p.id)).toMatchObject({ status: "APPROVED", approvedSingleHolder: false });
  });

  it("treats a revised offer as made by the person who revised it", async () => {
    const w = await world();
    const partner = await w.partner();
    await confirmRateCard(w.founder, "Checked every price against our costs and the market");
    const p = await createProposal(w.bd, w.lead.id, THIN);
    await approveBelowMargin(w.founder, p.id, REASON);
    await sendProposal(w.bd, p.id);
    const fresh = await reviseProposal(w.founder, p.id);
    await expect(approveBelowMargin(w.founder, fresh.id, REASON)).rejects.toThrow(DIFFERENT);
    await approveBelowMargin(partner, fresh.id, REASON);
  });

  it("does not free the person who set a price when somebody else revises the sent offer, which carries that price forward", async () => {
    const w = await world();
    const partner = await w.partner();
    await confirmRateCard(w.founder, "Checked every price against our costs and the market");
    const p = await createProposal(w.founder, w.lead.id, CHEAPER);
    await approveBelowMargin(partner, p.id, REASON);
    await sendProposal(w.bd, p.id);
    const fresh = await reviseProposal(w.bd, p.id);
    await expect(approveBelowMargin(w.founder, fresh.id, REASON)).rejects.toThrow(DIFFERENT);
    await approveBelowMargin(partner, fresh.id, REASON);
  });

  it("knows the maker of a proposal made before editors were recorded", async () => {
    const w = await world();
    await w.partner();
    const p = await createProposal(w.founder, w.lead.id, THIN);
    await db.proposal.update({ where: { id: p.id }, data: { pricedByUserIds: [] } });
    await expect(approveBelowMargin(w.founder, p.id, REASON)).rejects.toThrow(DIFFERENT);
  });
});

describe("when nobody else can approve", () => {
  it("lets the only pricing owner approve their own price with a full reason, and flags it", async () => {
    const w = await world();
    const p = await createProposal(w.founder, w.lead.id, THIN);
    await expect(approveBelowMargin(w.founder, p.id, "Fine by me today")).rejects.toThrow(/only person.*at least 20/);
    await approveBelowMargin(w.founder, p.id, REASON);
    expect(await stored(p.id)).toMatchObject({ status: "APPROVED", approvedSingleHolder: true, approvalNote: REASON });
    const entry = await db.auditLog.findFirstOrThrow({ where: { organizationId: w.t.org.id, action: "PROPOSAL_APPROVE_BELOW_MARGIN" } });
    expect(entry.newValue).toMatchObject({ singleHolder: true });
  });

  it("does not count a switched-off account as somebody else", async () => {
    const w = await world();
    await person(w.t.org.id, "COMPANY_ADMIN", "gone", false);
    const p = await createProposal(w.founder, w.lead.id, THIN);
    await approveBelowMargin(w.founder, p.id, REASON);
    expect(await stored(p.id)).toMatchObject({ approvedSingleHolder: true });
  });

  it("does not leave two owners who both set the price stuck: either may approve, flagged", async () => {
    const w = await world();
    const partner = await w.partner();
    const p = await createProposal(w.founder, w.lead.id, THIN);
    await updateProposal(partner, p.id, CHEAPER);
    await approveBelowMargin(w.founder, p.id, REASON);
    expect(await stored(p.id)).toMatchObject({ approvedSingleHolder: true });
  });

  it("drops the flag with the approval when the price changes", async () => {
    const w = await world();
    const p = await createProposal(w.founder, w.lead.id, THIN);
    await approveBelowMargin(w.founder, p.id, REASON);
    await updateProposal(w.founder, p.id, { ...THIN, headcount: 60 });
    expect(await stored(p.id)).toMatchObject({ status: "DRAFT", approvedSingleHolder: false, approvedByUserId: null });
  });
});

describe("backstops", () => {
  it("refuses an approval of a price that changed after the approver saw it", async () => {
    const w = await world();
    const p = await createProposal(w.bd, w.lead.id, THIN);
    await updateProposal(w.bd, p.id, { ...THIN, headcount: 60 });
    await expect(approveBelowMargin(w.founder, p.id, REASON, 125000)).rejects.toThrow(/price has changed/);
    await approveBelowMargin(w.founder, p.id, REASON, 150000);
  });

  it("is held by the database too: an unflagged approval by a person who set the price cannot be written", async () => {
    const w = await world();
    const p = await createProposal(w.founder, w.lead.id, THIN);
    await expect(
      db.proposal.update({ where: { id: p.id }, data: { status: "APPROVED", approvedByUserId: w.founder.userId, approvedBy: w.founder.name, approvedAt: new Date(), approvalNote: REASON } }),
    ).rejects.toThrow(/Proposal_own_price_check|check constraint/);
  });
});
