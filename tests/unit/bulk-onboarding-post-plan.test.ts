import { describe, expect, it } from "vitest";
import type { ParsedWorkbook } from "@/lib/bulk-onboarding/reader";
import { planPosting, type PlanReference } from "@/lib/bulk-onboarding/post-plan";
import { SAMPLE } from "@/lib/bulk-onboarding/sample";
import { schemaHash, sheetDefs, type SheetKey } from "@/lib/bulk-onboarding/schema";

/**
 * Bulk onboarding, phase 3a (docs/plans/bulk-onboarding.md, section 4c): the PLAN of what posting would make. Pure, no database: the company's existing records are handed in as plain data.
 * Invented data only (the fictional two-client sample of phase 1). The plan is also what the batch page shows BEFORE anyone posts, so it must never carry a guard's personal details.
 */
const REF = (over: Partial<PlanReference["existing"]> = {}): PlanReference => ({
  today: "2026-12-09",
  existing: { clients: new Set(), contracts: new Map(), sites: new Map(), structures: new Set(), ...over },
});

function fromSample(): ParsedWorkbook {
  const sheets = {} as ParsedWorkbook["sheets"];
  for (const d of sheetDefs()) {
    sheets[d.key] = { present: true, missingHeadings: [], rows: SAMPLE[d.key].map((r, i) => ({ row: i + 2, values: Object.fromEntries(d.fields.map((f) => [f.key, String(r[f.key] ?? "")])) })) };
  }
  return { meta: { templateVersion: "1.0.0", schemaHash: schemaHash(), modules: [], generatedAt: "2026-12-09T08:00:00.000Z" }, sheets, fatal: [] };
}
const edit = (sheet: SheetKey, row: number, changes: Record<string, string>, base = fromSample()): ParsedWorkbook => {
  Object.assign(base.sheets[sheet].rows.find((r) => r.row === row)!.values, changes);
  return base;
};
const notPosted = (p: ReturnType<typeof planPosting>, code: string) => p.notPosted.find((n) => n.code === code);

describe("the plan for the fictional sample", () => {
  const plan = planPosting(fromSample(), REF());

  it("makes two clients, each with its contract", () => {
    expect(plan.clients.map((c) => c.code)).toEqual(["LBP", "HEL"]);
    const lbp = plan.clients[0];
    expect(lbp).toMatchObject({ name: "Lagoon Bank Plc", status: "ACTIVE", startDate: "2026-01-01", contract: { number: "LBP-2026-001", start: "2026-01-01", end: "2026-12-31", status: "ACTIVE" } });
    expect(plan.clients[1].contract).toMatchObject({ number: "HEL-2026-004", end: null, status: "ACTIVE" });
  });

  it("makes each site once, with the sum of its quota as the approved strength, and keeps every quota row", () => {
    expect(plan.sites.map((s) => [s.code, s.clientCode, s.approvedStrength, s.quotas.length])).toEqual([["LBP-HQ", "LBP", 5, 2], ["LBP-IKJ", "LBP", 2, 1], ["HEL-ESTATE", "HEL", 6, 3]]);
    const hel = plan.sites[2];
    expect(hel).toMatchObject({ name: "Harbour Estate gate", state: "Rivers", lga: "Port Harcourt", region: "South South", startDate: "2026-03-01" });
    expect(hel.quotas.map((q) => [q.grade, q.shift, q.headcount])).toEqual([["Guard", "DAY", 3], ["Guard", "NIGHT", 2], ["Team Lead", "DAY", 1]]);
    expect(plan.sites[0].quotas[0]).toMatchObject({ hoursPerWeek: "72" });
  });

  it("makes one role structure for each client and grade from the FIRST row, as exact percentages that total 100", () => {
    const roles = plan.structures.flatMap((g) => g.roles.map((r) => `${g.clientCode}|${r.grade}`));
    expect(roles).toEqual(["LBP|Guard", "LBP|Supervisor", "HEL|Guard"]);
    const guard = plan.structures[0].roles[0];
    expect(guard).toMatchObject({ effectiveFrom: "2026-01-01", effectiveTo: "2026-06-30" });
    expect(guard.components.map((c) => [c.code, c.percentage])).toEqual([["BASIC", "40"], ["HOUSING", "20"], ["TRANSPORT", "15"], ["UTILITY", "10"], ["MEAL", "5"], ["LEAVE", "10"]]);
    for (const g of plan.structures) for (const r of g.roles) expect(r.components.reduce((a, c) => a + Number(c.percentage), 0)).toBe(100);
    expect(plan.structures[0]).toMatchObject({ parentName: "Lagoon Bank Plc salary structure" });
  });

  it("takes the taxable and pensionable flags from the PAY_COMPONENTS sheet", () => {
    const base = fromSample();
    const housing = base.sheets.PAY_COMPONENTS.rows.find((r) => r.values.component_code === "HOUSING")!;
    housing.values.pensionable = "No";
    housing.values.taxable = "No";
    const p = planPosting(base, REF());
    expect(p.structures[0].roles[0].components.find((c) => c.code === "HOUSING")).toMatchObject({ taxable: false, pensionable: false });
    expect(p.structures[0].roles[0].components.find((c) => c.code === "BASIC")).toMatchObject({ taxable: true, pensionable: true });
  });

  it("says what it will NOT post, and why, so nothing is dropped silently", () => {
    expect(notPosted(plan, "STRUCTURE_LATER_VERSION")).toMatchObject({ sheet: "SALARY_STRUCTURE", rows: [3] });
    expect(notPosted(plan, "STRUCTURE_AMOUNTS")).toMatchObject({ sheet: "SALARY_STRUCTURE", rows: [6] });
    expect(notPosted(plan, "STRUCTURE_PAY_EXTRAS")?.rows.length).toBe(5);
    expect(notPosted(plan, "BILLING_RATE")?.rows.length).toBe(5);
    expect(notPosted(plan, "PAYROLL_GROUP_BATCH")?.rows).toEqual([2, 3]);
    expect(notPosted(plan, "GUARDS")?.rows.length).toBe(14);
    expect(notPosted(plan, "OPENING_BALANCES")?.rows).toEqual([2]);
    expect(notPosted(plan, "PERIOD_INPUTS")?.rows).toEqual([2]);
    for (const n of plan.notPosted) expect(n.reason.length, n.code).toBeGreaterThan(20);
  });

  it("counts what it would make and what is already there", () => {
    expect(plan.counts).toMatchObject({ clients: { file: 2, create: 2, exists: 0 }, contracts: { file: 2, create: 2, exists: 0 }, sites: { file: 3, create: 3, exists: 0 }, quotas: { file: 6, create: 6, exists: 0 }, structures: { file: 3, create: 3, exists: 0 } });
    const again = planPosting(fromSample(), REF({ clients: new Set(["LBP"]), contracts: new Map([["LBP-2026-001", "LBP"]]), sites: new Map([["LBP-HQ", "LBP"]]), structures: new Set(["LBP|guard"]) }));
    expect(again.counts).toMatchObject({ clients: { create: 1, exists: 1 }, contracts: { create: 1, exists: 1 }, sites: { create: 2, exists: 1 }, quotas: { create: 4, exists: 2 }, structures: { create: 2, exists: 1 } });
  });

  it("carries nothing about a guard: no name, phone, NIN or account number is in the plan", () => {
    const text = JSON.stringify(plan);
    for (const secret of ["Adeyemi", "Tunde", "08030000001", "00000000001", "0100000001", "EMP-0001"]) expect(text, secret).not.toContain(secret);
  });
});

describe("what changes the plan", () => {
  it("makes a contract EXPIRED when its end date is already past, and ACTIVE otherwise", () => {
    const p = planPosting(edit("CLIENTS", 2, { contract_end: "2026-06-30" }), REF());
    expect(p.clients[0].contract.status).toBe("EXPIRED");
    expect(planPosting(edit("CLIENTS", 2, { contract_end: "2026-12-09" }), REF()).clients[0].contract.status).toBe("ACTIVE");
  });

  it("maps the client status and keeps the billing contact only when it is filled in", () => {
    const base = edit("CLIENTS", 3, { status: "Suspended", billing_contact: "Ms Ada Example", billing_email: "billing@example.test" });
    edit("CLIENTS", 2, { billing_contact: "", billing_email: "" }, base);
    const p = planPosting(base, REF());
    expect(p.clients[1]).toMatchObject({ status: "SUSPENDED", contactPerson: "Ms Ada Example", email: "billing@example.test" });
    expect(p.clients[0].contactPerson).toBeUndefined();
    expect(p.clients[0].email).toBeUndefined();
  });

  it("keeps a shift as the file wrote it: blank is any, and Rotating stays Rotating", () => {
    const base = edit("SITES_QUOTA", 2, { shift: "" });
    edit("SITES_QUOTA", 3, { shift: "Rotating" }, base);
    const q = planPosting(base, REF()).sites[0].quotas.map((x) => x.shift);
    expect(q).toEqual(["ANY", "ROTATING"]);
  });

  it("does not post the first row of a client and grade when that row is in the amounts mode, nor the rows after it", () => {
    const base = fromSample();
    base.sheets.SALARY_STRUCTURE.rows[0].values.entry_mode = "Component amounts";
    const p = planPosting(base, REF());
    expect(p.structures[0].roles.map((r) => r.grade)).toEqual(["Supervisor"]);
    expect(notPosted(p, "STRUCTURE_AMOUNTS")?.rows).toEqual([2, 6]);
    expect(notPosted(p, "STRUCTURE_LATER_VERSION")?.rows).toEqual([3]);
  });

  it("does not post a structure for one site", () => {
    const p = planPosting(edit("SALARY_STRUCTURE", 4, { site_code: "LBP-HQ" }), REF());
    expect(p.structures[0].roles.map((r) => r.grade)).toEqual(["Guard"]);
    expect(notPosted(p, "STRUCTURE_SITE")?.rows).toEqual([4]);
  });

  it("leaves out a row that has no client code, instead of guessing", () => {
    const p = planPosting(edit("CLIENTS", 2, { client_code: "" }), REF());
    expect(p.clients.map((c) => c.code)).toEqual(["HEL"]);
  });

  it("plans nothing from an unreadable workbook", () => {
    const bad = fromSample();
    bad.fatal = ["This is not the onboarding template."];
    const p = planPosting(bad, REF());
    expect(p.clients).toEqual([]);
    expect(p.sites).toEqual([]);
    expect(p.structures).toEqual([]);
  });
});
