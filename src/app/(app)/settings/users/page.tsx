import { requirePage } from "@/lib/auth/session";
import { listUsers } from "@/server/services/users";
import { currentOwner, ownershipHistory } from "@/server/services/tenant-owner";
import { getTwoFactorRequirement, ROLES } from "@/server/services/security";
import { iso } from "@/lib/dates";
import { enumOptions, options } from "@/server/options";
import { fmtDate } from "@/lib/dates";
import { FormPanel, PageHeader, Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { ActionButton } from "@/components/action-button";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { createUserAction, designateOwnerAction, revokeOwnerAction, setUserActiveAction, transferOwnerAction } from "@/app/actions/workforce";
import { resetUserTwoFactorAction, setTwoFactorRequirementAction } from "@/app/actions/auth";

export default async function UsersPage() {
  const ctx = await requirePage("users.manage");
  const [users, o, tf, owner, ownerHistory] = await Promise.all([listUsers(ctx), options(ctx), getTwoFactorRequirement(ctx), currentOwner(ctx.orgId), ownershipHistory(ctx.orgId)]);
  const admins = users.filter((u) => u.role === "COMPANY_ADMIN" && u.active && u.id !== owner.owner?.userId).map((u) => ({ value: u.id, label: `${u.name} (${u.email})` }));
  const mayHandOver = owner.owner && (owner.owner.userId === ctx.userId || ctx.role === "SUPER_ADMIN");
  const enrolled = new Set(users.filter((u) => u.totpEnabled).map((u) => u.id));
  return (
    <>
      <PageHeader title="Users" />
      <FormPanel title="Create user">
        <SmartForm
          columns={3}
          fields={[
            { name: "name", label: "Full name", required: true },
            { name: "email", label: "Email", type: "email", required: true },
            {
              name: "role",
              label: "Role",
              type: "select",
              required: true,
              options: enumOptions([
                "COMPANY_ADMIN",
                "HR_ADMIN",
                "OPERATIONS",
                "PAYROLL_ADMIN",
                "FINANCE",
                "AUDITOR",
                "SUPERVISOR",
                "EMPLOYEE",
                "BUSINESS_DEV",
                "SALES_REP",
                "SALES_MANAGER",
                "ACCOUNT_MANAGER",
              ]),
            },
            {
              name: "password",
              label: "Initial password",
              type: "password",
              required: true,
              help: "Min 8 characters",
            },
            {
              name: "employeeId",
              label: "Linked employee (for EMPLOYEE role)",
              type: "select",
              options: o.employees,
              span: 2,
            },
          ]}
          action={createUserAction}
          submitLabel="Create user"
        />
      </FormPanel>
      <Section
        title="Tenant Owner"
        description="The one Company Administrator named as the company's owner. It is a designation, not a role: it gives no right to run, review, approve or release a payroll. The owner is the person who may later ask for the sole-operator exception."
        actions={owner.status === "OK" ? <Badge tone="green">Owner in place</Badge> : owner.status === "NEEDS_REASSIGNING" ? <Badge tone="red">Owner needs reassigning</Badge> : <Badge tone="amber">No owner designated</Badge>}
      >
        {owner.owner && (
          <p className="mb-3 text-sm">
            <b>{owner.owner.user.name}</b> ({owner.owner.user.email}), designated by {owner.owner.designatedBy} on {fmtDate(owner.owner.designatedAt)}.
            {owner.status === "NEEDS_REASSIGNING" ? " This person is switched off, no longer a Company Administrator or past their access date: another Company Administrator must designate a new owner, and no governance exception can be requested until then." : ""}
          </p>
        )}
        {owner.status !== "OK" && admins.length > 0 && (
          <SmartForm
            columns={3}
            submitLabel="Designate owner"
            fields={[
              { name: "userId", label: "Company Administrator", type: "select", required: true, options: admins },
              { name: "confirmed", label: "I confirm this person is the company's Tenant Owner", type: "checkbox", required: true, span: 2 },
            ]}
            action={designateOwnerAction}
          />
        )}
        {owner.status === "OK" && mayHandOver && (
          <>
            {admins.length > 0 && (
              <SmartForm
                columns={3}
                submitLabel="Hand ownership over"
                fields={[
                  { name: "userId", label: "New owner (a Company Administrator)", type: "select", required: true, options: admins },
                  { name: "reason", label: "Reason", required: true },
                  { name: "confirmed", label: "I confirm I am handing the company's ownership over", type: "checkbox", required: true },
                ]}
                action={transferOwnerAction}
              />
            )}
            <div className="mt-3">
              <ActionButton action={revokeOwnerAction} reason reasonPlaceholder="Why the company will have no owner" variant="outline">
                End ownership
              </ActionButton>
            </div>
          </>
        )}
        {owner.status === "OK" && !mayHandOver && <p className="text-xs text-muted-foreground">Only the owner (or the platform administrator) can hand ownership over.</p>}
        {ownerHistory.length > 1 || (ownerHistory.length === 1 && !ownerHistory[0].current) ? (
          <details className="mt-3 text-xs">
            <summary className="cursor-pointer">History of ownership</summary>
            <ul className="mt-1 list-disc pl-5">
              {ownerHistory.map((h) => (
                <li key={h.id}>
                  {h.user.name}: from {fmtDate(h.designatedAt)}
                  {h.endedAt ? ` to ${fmtDate(h.endedAt)} (${(h.endKind ?? "").toLowerCase()}${h.endReason ? `: ${h.endReason}` : ""})` : " (current)"}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </Section>
      <Section
        title="Two-factor sign-in"
        description={
          tf.roles.length && tf.enforceFrom
            ? `Required for ${tf.roles.map((r) => r.replace(/_/g, " ").toLowerCase()).join(", ")} from ${iso(tf.enforceFrom)}. ${tf.missing} of ${tf.covered} active user(s) in those roles haven't set it up${tf.missing ? " — from that day they can reach nothing but My security until they do" : ""}.`
            : "Not required for any role. Pick the roles that must use an authenticator app, and the first day it is compulsory: until then they are only reminded."
        }
      >
        <SmartForm
          columns={3}
          submitLabel="Save"
          resetOnSuccess={false}
          action={setTwoFactorRequirementAction}
          fields={[
            ...ROLES.filter((r) => r !== "EMPLOYEE" && r !== "SUPERVISOR").map((r) => ({ name: `role_${r}`, label: r.replace(/_/g, " "), type: "checkbox" as const, defaultValue: tf.roles.includes(r) })),
            { name: "enforceFrom", label: "Compulsory from", type: "date", defaultValue: tf.enforceFrom ? iso(tf.enforceFrom) : undefined, help: "Leave every box clear to switch it off." },
          ]}
        />
      </Section>
      <Section title={`${users.length} user(s)`} flush>
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              <TH>Email</TH>
              <TH>Role</TH>
              <TH>Employee</TH>
              <TH>Last login</TH>
              <TH>Status</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {users.map((u) => (
              <TR key={u.id}>
                <TD>{u.name}</TD>
                <TD>{u.email}</TD>
                <TD>
                  <Badge tone="blue">{u.role}</Badge>
                </TD>
                <TD className="font-mono text-xs">{u.employee?.employeeNumber ?? "—"}</TD>
                <TD className="text-xs">{u.lastLoginAt ? fmtDate(u.lastLoginAt) : "—"}</TD>
                <TD>{u.active ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}</TD>
                <TD>
                  {u.id !== ctx.userId && (
                    <ActionButton action={setUserActiveAction.bind(null, u.id, !u.active)} variant="outline">
                      {u.active ? "Deactivate" : "Activate"}
                    </ActionButton>
                  )}
                  {u.id !== ctx.userId && enrolled.has(u.id) && (
                    <ActionButton action={resetUserTwoFactorAction.bind(null, u.id)} reason reasonPlaceholder="Why, and how you checked it's really them" variant="outline">
                      Reset 2FA
                    </ActionButton>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Section>
    </>
  );
}
