/**
 * The rate card is confirmed by someone other than whoever changed it (docs/plans/rate-card-second-person.md). Without this, one pricing owner can lower the target margin, confirm the
 * card alone, and no proposal priced at the lower margin needs anybody's approval. A pricing owner who is the only one may confirm their own change with a written reason of at least 20
 * characters, and the confirmation is flagged.
 */
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { Ctx } from "@/lib/auth/context";
import { enableBureau } from "@/server/services/bureau";
import { confirmRateCard, getRateCard, saveAddOn, savePackage, saveSetting } from "@/server/services/proposals";
import { isolatedOrg, uid } from "../helpers";

async function person(orgId: string, role: Ctx["role"], label: string, active = true): Promise<Ctx> {
  const u = await db.user.create({ data: { organizationId: orgId, email: `${label}.${uid()}${uid()}@card.test`.toLowerCase(), name: `${label} ${role}`, role, passwordHash: "x", active } });
  return { userId: u.id, orgId, role, name: u.name, email: u.email, employeeId: null };
}

/** A bureau with ONE pricing owner (the founder). `partner()` adds another. */
async function world() {
  const t = await isolatedOrg();
  const founder = await person(t.org.id, "COMPANY_ADMIN", "founder");
  await enableBureau(founder);
  await getRateCard(founder);
  const partner = () => person(t.org.id, "COMPANY_ADMIN", "partner");
  return { t, founder, partner };
}

const SETTING = { hourlyCost: 3000, softwareFixed: 20000, softwarePerEmployee: 150, overheadPct: 20, targetMarginPct: 40, vatRatePct: 7.5, validityDays: 30 };
const LOWER = { ...SETTING, targetMarginPct: 10 };
const NOTE = "Checked against our costs";
const REASON = "No other pricing owner yet; checked against three quotes";
const stored = (orgId: string) => db.pricingSetting.findUniqueOrThrow({ where: { organizationId: orgId } });
const DIFFERENT = /different person confirms/;

describe("whoever changed the figures does not confirm them", () => {
  it("refuses the owner who lowered the target margin while another could confirm, and lets that other person confirm", async () => {
    const w = await world();
    const partner = await w.partner();
    await saveSetting(w.founder, LOWER);
    await expect(confirmRateCard(w.founder, REASON)).rejects.toThrow(DIFFERENT);
    expect((await stored(w.t.org.id)).confirmedAt).toBeNull();
    await confirmRateCard(partner, NOTE);
    expect(await stored(w.t.org.id)).toMatchObject({ confirmedByUserId: partner.userId, confirmedSingleHolder: false, changedByUserIds: [w.founder.userId] });
  });

  it("counts a changed package price and a changed add-on too", async () => {
    const w = await world();
    await w.partner();
    const p = (await getRateCard(w.founder)).packages.find((x) => x.key === "PAYROLL_COMPLIANCE")!;
    await savePackage(w.founder, p.key, { perEmployeeRate: 100, monthlyMinimum: p.monthlyMinimum, onboardingFee: p.onboardingFee, baseHours: p.hours!.base, minutesPerEmployee: p.hours!.perEmployee, scope: p.scope, responsibilities: p.responsibilities, active: true });
    await expect(confirmRateCard(w.founder, REASON)).rejects.toThrow(DIFFERENT);

    const v = await world();
    await v.partner();
    await saveAddOn(v.founder, { code: "EXTRA_SITE", name: "Additional site set-up", monthlyFee: 1 } as never);
    await expect(confirmRateCard(v.founder, REASON)).rejects.toThrow(DIFFERENT);
  });

  it("a save that changes nothing keeps the confirmation and names nobody", async () => {
    const w = await world();
    const partner = await w.partner();
    await confirmRateCard(w.founder, NOTE);
    await saveSetting(partner, SETTING);
    expect(await stored(w.t.org.id)).toMatchObject({ confirmedByUserId: w.founder.userId, changedByUserIds: [] });
  });

  it("starts afresh at the first change after a confirmation", async () => {
    const w = await world();
    const partner = await w.partner();
    await saveSetting(w.founder, LOWER);
    await confirmRateCard(partner, NOTE);
    await saveSetting(partner, SETTING);
    await expect(confirmRateCard(partner, REASON)).rejects.toThrow(DIFFERENT);
    await confirmRateCard(w.founder, NOTE);
    expect(await stored(w.t.org.id)).toMatchObject({ confirmedByUserId: w.founder.userId, confirmedSingleHolder: false, changedByUserIds: [partner.userId] });
  });

  it("is not got round by confirming again after somebody else has", async () => {
    const w = await world();
    const partner = await w.partner();
    await saveSetting(w.founder, LOWER);
    await confirmRateCard(partner, NOTE);
    await expect(confirmRateCard(w.founder, REASON)).rejects.toThrow(DIFFERENT);
  });

  it("leaves a card nobody has changed (the starting values) to one owner", async () => {
    const w = await world();
    await w.partner();
    await confirmRateCard(w.founder, NOTE);
    expect(await stored(w.t.org.id)).toMatchObject({ confirmedByUserId: w.founder.userId, confirmedSingleHolder: false });
  });
});

describe("the only pricing owner", () => {
  it("confirms their own change with a reason of 20 characters, and it is flagged and audited", async () => {
    const w = await world();
    await person(w.t.org.id, "COMPANY_ADMIN", "left", false); // a deactivated owner is nobody
    await saveSetting(w.founder, LOWER);
    await expect(confirmRateCard(w.founder, "Looks fine to me")).rejects.toThrow(/only person.*at least 20/);
    await confirmRateCard(w.founder, REASON);
    expect(await stored(w.t.org.id)).toMatchObject({ confirmedByUserId: w.founder.userId, confirmedSingleHolder: true });
    const line = await db.auditLog.findFirstOrThrow({ where: { organizationId: w.t.org.id, action: "PRICING_CONFIRM" } });
    expect(line.newValue).toMatchObject({ singleHolder: true });
  });
});

describe("two owners who have both changed figures", () => {
  it("need both of them to confirm, so each one's changes are checked by the other", async () => {
    const w = await world();
    const partner = await w.partner();
    await saveSetting(w.founder, LOWER);
    await saveAddOn(partner, { code: "EXTRA_SITE", name: "Additional site set-up", monthlyFee: 1 } as never);
    await confirmRateCard(partner, NOTE);
    expect((await stored(w.t.org.id)).confirmedAt).toBeNull();
    await expect(confirmRateCard(partner, REASON)).rejects.toThrow(/already confirmed your part/);
    await confirmRateCard(w.founder, NOTE);
    const s = await stored(w.t.org.id);
    expect(s.confirmedAt).not.toBeNull();
    expect(s).toMatchObject({ confirmedByUserId: w.founder.userId, firstConfirmedByUserId: partner.userId, confirmedSingleHolder: false });
  });

  it("starts the two confirmations again if a figure changes between them", async () => {
    const w = await world();
    const partner = await w.partner();
    await saveSetting(w.founder, LOWER);
    await saveSetting(partner, { ...LOWER, hourlyCost: 2500 });
    await confirmRateCard(partner, NOTE);
    await saveSetting(partner, { ...LOWER, hourlyCost: 2000 });
    await confirmRateCard(w.founder, NOTE);
    expect((await stored(w.t.org.id)).confirmedAt).toBeNull();
  });
});

describe("what was seen, and what the screen and database hold", () => {
  it("refuses to confirm figures that changed after the page was opened", async () => {
    const w = await world();
    const partner = await w.partner();
    const seen = (await getRateCard(partner)).version;
    await saveSetting(w.founder, LOWER);
    await expect(confirmRateCard(partner, NOTE, seen)).rejects.toThrow(/changed since you looked/);
    await confirmRateCard(partner, NOTE, (await getRateCard(partner)).version);
    expect((await stored(w.t.org.id)).confirmedByUserId).toBe(partner.userId);
  });

  it("tells the screen whether this person may confirm", async () => {
    const w = await world();
    await saveSetting(w.founder, LOWER);
    expect((await getRateCard(w.founder)).own).toBe("reason");
    const partner = await w.partner();
    expect((await getRateCard(w.founder)).own).toBe("blocked");
    expect((await getRateCard(partner)).own).toBe("no");
  });

  it("is held by the database: a changer is not the confirmer unless flagged or second of two", async () => {
    const w = await world();
    await saveSetting(w.founder, LOWER);
    const mine = { confirmedAt: new Date(), confirmedBy: w.founder.name, confirmedByUserId: w.founder.userId };
    await expect(db.pricingSetting.update({ where: { organizationId: w.t.org.id }, data: mine })).rejects.toThrow();
  });
});
