import { describe, expect, it } from "vitest";
import { defaultSubscription } from "@/lib/edition";
import { planModules } from "@/lib/entitlements/resolve";
import { checkPlan } from "@/lib/entitlements/resolve";

/** People Suite, step S1 (docs/plans/core-suite-isolation.md): the deployment profile EDITION chooses what a NEW company is given. Unset means today's behaviour, unchanged. */
describe("the default subscription of a new company", () => {
  it("is the Payroll Core plan when no edition is set, exactly as before", () => {
    expect(defaultSubscription(undefined)).toMatchObject({ planKey: "payroll_essentials", addOns: [] });
    expect(defaultSubscription("")).toMatchObject({ planKey: "payroll_essentials", addOns: [] });
  });

  it("is the whole existing suite for the full edition", () => {
    expect(defaultSubscription("full")).toMatchObject({ planKey: "workforce_suite", addOns: [] });
  });

  it("is Workforce + HR + Payroll with self-service and analytics for the people_suite edition, and no sales, operations, client, finance or accounting module", () => {
    const d = defaultSubscription("people_suite");
    expect(d.planKey).toBe("hr_payroll");
    expect(d.addOns).toEqual(["analytics"]);
    const modules = [...new Set([...planModules("hr_payroll"), ...d.addOns])].sort();
    expect(modules).toEqual(["analytics", "core", "hr", "payroll", "self_service"]);
    for (const optional of ["crm", "contracts_deployment", "time_attendance", "client_billing", "accounting", "payables_procurement", "inventory", "client_portal"]) expect(modules).not.toContain(optional);
  });

  it("holds together: the plan and its add-ons need nothing that is missing", () => {
    for (const edition of ["people_suite", "full", undefined]) {
      const d = defaultSubscription(edition);
      expect(checkPlan(d.planKey as never, d.addOns as never).ok, String(edition)).toBe(true);
    }
  });

  it("is not case or space sensitive, and an unknown edition falls back to today's behaviour rather than to more access", () => {
    expect(defaultSubscription(" People_Suite ").planKey).toBe("hr_payroll");
    expect(defaultSubscription("everything").planKey).toBe("payroll_essentials");
  });
});
