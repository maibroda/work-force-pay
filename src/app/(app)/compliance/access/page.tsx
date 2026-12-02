import { requirePage } from "@/lib/auth/session";
import { fmtDate } from "@/lib/dates";
import { db } from "@/lib/db";
import { listPolicyGrants, policyOwnerOrgId } from "@/server/services/policy-register";
import { FormPanel, PageHeader, Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { ActionButton } from "@/components/action-button";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { grantPolicyCapabilityAction, revokePolicyCapabilityAction } from "@/app/actions/policy-register";

export default async function PolicyAccessPage() {
  const ctx = await requirePage("policy.grants.manage");
  const owner = await policyOwnerOrgId(ctx.orgId);
  const [grants, users] = await Promise.all([listPolicyGrants(ctx), db.user.findMany({ where: { organizationId: owner, active: true }, select: { id: true, name: true, email: true, role: true }, orderBy: { name: "asc" } })]);
  const today = new Date();
  const live = (g: (typeof grants)[number]) => !g.revokedAt && (!g.endsOn || g.endsOn >= today);
  return (
    <>
      <PageHeader
        title="Who may record a legal review or approve an activation"
        description="Only people the founder names here can record an adviser's review, or approve another person's request to switch hourly pay or the recovery on in a production company. No role carries either right, not even the company administrator. An external adviser can be given a sign-in with an end date and two-factor authentication, or an authorised person can enter the review from the adviser's written advice."
      />
      <Section title={`Grants (${grants.length})`} flush>
        <Table>
          <THead>
            <TR>
              <TH>Person</TH>
              <TH>Right</TH>
              <TH>Reason</TH>
              <TH>Granted</TH>
              <TH>Ends</TH>
              <TH>State</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {grants.map((g) => (
              <TR key={g.id}>
                <TD>
                  {g.user.name}
                  <div className="text-xs text-muted-foreground">{g.user.email}{g.user.external ? " · external" : ""}</div>
                </TD>
                <TD className="text-xs">{g.capability === "APPROVE_ACTIVATION" ? "Approve an activation" : "Record a legal review"}</TD>
                <TD className="text-xs">{g.reason}</TD>
                <TD className="text-xs">{fmtDate(g.grantedAt)} by {g.grantedBy}</TD>
                <TD className="text-xs">{g.endsOn ? fmtDate(g.endsOn) : "No end"}</TD>
                <TD className="text-xs">{g.revokedAt ? `Revoked ${fmtDate(g.revokedAt)}` : live(g) ? "Active" : "Ended"}</TD>
                <TD className="text-right">
                  {!g.revokedAt && (
                    <ActionButton action={revokePolicyCapabilityAction.bind(null, g.id)} confirm="Revoke this right?" variant="outline">
                      Revoke
                    </ActionButton>
                  )}
                </TD>
              </TR>
            ))}
            {!grants.length && (
              <TR>
                <TD colSpan={7} className="py-6 text-center text-sm text-muted-foreground">
                  Nobody has been granted either right yet, so no review can be recorded and no activation approved.
                </TD>
              </TR>
            )}
          </TBody>
        </Table>
      </Section>
      <FormPanel title="Grant a right">
        <SmartForm
          columns={2}
          submitLabel="Grant"
          action={grantPolicyCapabilityAction}
          fields={[
            { name: "capability", label: "Right", type: "select", required: true, options: [{ value: "RECORD_REVIEW", label: "Record a legal review" }, { value: "APPROVE_ACTIVATION", label: "Approve an activation (switch hourly pay or the recovery on in a production company)" }] },
            { name: "userId", label: "Person", type: "select", required: true, options: users.map((u) => ({ value: u.id, label: `${u.name} (${u.role.toLowerCase().replace(/_/g, " ")})` })) },
            { name: "endsOn", label: "Last day (optional)", type: "date" },
            { name: "reason", label: "Reason", required: true, span: 2 },
          ]}
        />
      </FormPanel>
    </>
  );
}
