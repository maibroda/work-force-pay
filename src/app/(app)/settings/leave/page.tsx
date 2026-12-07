import { requirePage } from "@/lib/auth/session";
import { getLeavePolicy } from "@/server/services/leave";
import { PageHeader, Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { updateLeavePolicyAction } from "@/app/actions/leave";

export default async function LeavePolicyPage() {
  const ctx = await requirePage("leave.manage");
  const p = await getLeavePolicy(ctx.orgId);
  return (
    <>
      <PageHeader
        title="Leave policy"
        crumbs={[{ href: "/leave", label: "Leave management" }]}
        description="Applies to every employee. Changes affect new requests and balances going forward; requests already made keep the days they were charged."
      />
      <Section title="Annual leave">
        <SmartForm
          columns={3}
          submitLabel="Save policy"
          resetOnSuccess={false}
          action={updateLeavePolicyAction}
          fields={[
            {
              name: "annualDays",
              label: "Working days per year",
              type: "number",
              required: true,
              min: 1,
              max: 60,
              defaultValue: p.annualDays,
              help: "Entitlement for each leave year.",
            },
            {
              name: "eligibilityMonths",
              label: "Months of service before leave is due",
              type: "number",
              required: true,
              min: 0,
              max: 60,
              defaultValue: p.eligibilityMonths,
              help: "0 makes leave due from the first day. Renews every 12 months after.",
            },
            {
              name: "workingDaysPerWeek",
              label: "Working week",
              type: "select",
              required: true,
              defaultValue: p.workingDaysPerWeek,
              options: [
                { value: "5", label: "5 days (Mon–Fri)" },
                { value: "6", label: "6 days (Mon–Sat)" },
                { value: "7", label: "7 days (every day)" },
              ],
              help: "Which days count against the leave balance. It is also the working week for a contract on the working-days basis that sets none of its own.",
            },
            {
              name: "sickDaysPerYear",
              label: "Paid sick days a year (staff paid by the hour)",
              type: "number",
              min: 0,
              max: 60,
              defaultValue: p.sickDaysPerYear,
              help: "0 = paid sick leave is not set up and no spell of sickness can be recorded. Above 0, a person paid by the hour can have a spell of sickness recorded, with a medical certificate, approved by HR (never by the person who recorded it), up to this many working days in each leave year (the same leave year and the same service period as annual leave). Days beyond it are recorded but not paid. A new company starts at 12; a figure already saved is not changed.",
              span: 3,
            },
            {
              name: "unpaidLeaveEnabled",
              label: "Allow unpaid leave",
              type: "checkbox",
              defaultValue: p.unpaidLeaveEnabled,
              help: "When on, an employee can ask for unpaid leave. Once approved, its working days are not paid days (pay is reduced as for an absence; pension, PAYE and NHF follow the reduced pay), and it does not use up annual leave.",
              span: 3,
            },
          ]}
        />
      </Section>
    </>
  );
}
