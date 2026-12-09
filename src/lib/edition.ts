/**
 * The deployment profile (docs/plans/core-suite-isolation.md, step S1): what a NEW company is given when it is made. It chooses a plan and add-ons from the entitlement catalogue; it adds
 * no module, no permission and no switch of its own, and it changes nothing for a company that already exists.
 *
 *  - not set (today's behaviour, unchanged): the Payroll Core plan, which is what a payroll bureau sells to its clients;
 *  - `people_suite`: Workforce + HR + Payroll with employee self-service and analytics (the plan "HR + Payroll" plus the analytics module); no sales, operations, client, finance or
 *    accounting module;
 *  - `full`: every module that exists today (the Workforce Suite plan).
 * An unknown value falls back to the unset behaviour, never to more access.
 */
export interface DefaultSubscription {
  planKey: string;
  addOns: string[];
  /** For the history entry of the subscription. */
  label: string;
}

export function defaultSubscription(edition: string | undefined | null): DefaultSubscription {
  switch ((edition ?? "").trim().toLowerCase()) {
    case "people_suite":
      return { planKey: "hr_payroll", addOns: ["analytics"], label: "People Suite" };
    case "full":
      return { planKey: "workforce_suite", addOns: [], label: "full edition" };
    default:
      return { planKey: "payroll_essentials", addOns: [], label: "Payroll Core" };
  }
}
