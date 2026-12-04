import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import { CURRENCIES, CURRENCY_CODES } from "@/lib/money";
import { KV, PageHeader, Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { updateOrganizationAction } from "@/app/actions/workforce";
import { setAttendanceApprovalAction } from "@/app/actions/attendance-approval";
import { attendanceApprovalState } from "@/server/services/attendance-approval";
import { AttendanceApprovalSwitch } from "@/components/attendance-approval-switch";
import { iso } from "@/lib/dates";

export default async function OrganizationPage() {
  const ctx = await requirePage();
  const org = await db.organization.findUniqueOrThrow({ where: { id: ctx.orgId } });
  const attendance = await attendanceApprovalState(ctx.orgId);
  return (
    <>
      <PageHeader
        title="Organization"
        description="Every organization-owned record is scoped by organizationId; users only ever see their own organization's data (enforced server-side)."
      />
      <Section title="Details">
        <KV
          items={[
            ["Name", org.name],
            ["Code", org.code],
            ["Address", org.address],
            ["Phone", org.phone],
            ["Email", org.email],
            ["Currency", `${org.currency} (${CURRENCIES[org.currency as keyof typeof CURRENCIES]?.symbol ?? org.currency})`],
          ]}
        />
      </Section>
      <Section title="Attendance approval" description="Whether recorded days of attendance must be approved by Operations (never by whoever recorded them) before a payroll can be approved. Off until you switch it on.">
        <AttendanceApprovalSwitch required={attendance.required} from={attendance.from} canChange={can(ctx.role, "settings.manage")} today={iso(new Date())} setAction={setAttendanceApprovalAction} />
      </Section>
      {can(ctx.role, "settings.manage") && (
        <Section
          title="Edit"
          description="Currency is a display setting only — amounts aren't converted, and most of the app still assumes NGN."
        >
          <SmartForm
            resetOnSuccess={false}
            fields={[
              { name: "name", label: "Name", required: true, defaultValue: org.name },
              { name: "email", label: "Email", type: "email", defaultValue: org.email ?? undefined },
              { name: "phone", label: "Phone", defaultValue: org.phone ?? undefined },
              { name: "address", label: "Address", defaultValue: org.address ?? undefined },
              {
                name: "currency",
                label: "Currency",
                type: "select",
                required: true,
                defaultValue: org.currency,
                options: CURRENCY_CODES.map((c) => ({ value: c, label: `${c} — ${CURRENCIES[c].symbol}` })),
              },
            ]}
            action={updateOrganizationAction}
          />
        </Section>
      )}
    </>
  );
}
