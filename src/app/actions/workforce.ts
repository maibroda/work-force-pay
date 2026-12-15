"use server";
import { actFor } from "./_run";
import * as emp from "@/server/services/employees";
import { applyIndustryTemplate } from "@/server/services/industry-templates";
import * as nr from "@/server/services/numbering";
import * as users from "@/server/services/users";
import * as tenantOwner from "@/server/services/tenant-owner";
import { db } from "@/lib/db";
import { logAudit } from "@/server/services/audit";
import { BusinessError } from "@/server/services/_base";
import { CURRENCY_CODES, type CurrencyCode } from "@/lib/money";
const act = actFor("workforce.ts");

type V = Record<string, unknown>;

export async function createEmployeeAction(v: V) {
  return act(
    "employee.manage",
    async (ctx) => {
      const e = await emp.createEmployee(ctx, v as emp.EmployeeInput);
      return {
        message: `Employee created — number ${e.employeeNumber} generated automatically.`,
        redirectTo: `/employees/${e.id}`,
      };
    },
    ["/employees"],
  );
}
export async function updateEmployeeAction(id: string, v: V) {
  return act(
    "employee.manage",
    async (ctx) => {
      await emp.updateEmployee(ctx, id, v as emp.EmployeeInput, v.changeReason as string | undefined);
      return { message: "Employee updated." };
    },
    ["/employees"],
  );
}
export async function createOverrideAction(v: V) {
  return act(
    "override.manage",
    async (ctx) => {
      await emp.createSalaryOverride(ctx, v as never);
      return { message: "Employee Salary Override recorded (base structure unchanged)." };
    },
    ["/employees"],
  );
}
/** Adds an industry's usual job categories (labels only) in one step; categories already there are left alone. */
export async function applyIndustryTemplateAction(v: V) {
  return act(
    "employee.manage",
    async (ctx) => {
      const r = await applyIndustryTemplate(ctx, String((v as { key?: unknown }).key ?? ""));
      return { message: r.added.length ? `Added ${r.added.length} categories${r.skipped.length ? ` (${r.skipped.length} already there)` : ""}.` : "Nothing to add: they are all there already." };
    },
    ["/employees/categories"],
  );
}
export async function createCategoryAction(v: V) {
  return act(
    "employee.manage",
    async (ctx) => {
      await emp.createCategory(ctx, v as never);
    },
    ["/employees/categories"],
  );
}
export async function createDepartmentAction(v: V) {
  return act(
    "employee.manage",
    async (ctx) => {
      await emp.createDepartment(ctx, v as never);
    },
    ["/employees/departments"],
  );
}
export async function updateNumberingAction(v: V) {
  return act(
    "settings.manage",
    async (ctx) => {
      await nr.updateNumberingRule(ctx, {
        entity: String(v.entity),
        prefix: String(v.prefix ?? ""),
        separator: String(v.separator ?? "-"),
        digits: Number(v.digits),
        nextNumber: Number(v.nextNumber),
      });
      return { message: "Numbering rule updated." };
    },
    ["/settings/numbering"],
  );
}
export async function createUserAction(v: V) {
  return act(
    "users.manage",
    async (ctx) => {
      await users.createUser(ctx, v as never);
      return { message: "User created." };
    },
    ["/settings/users"],
  );
}
export async function setUserActiveAction(id: string, active: boolean) {
  return act(
    "users.manage",
    async (ctx) => {
      await users.setUserActive(ctx, id, active);
    },
    ["/settings/users"],
  );
}
const ticked = (x: unknown) => x === true || x === "on" || x === "true";
export async function designateOwnerAction(v: V) {
  return act("tenant.owner.manage", async (ctx) => {
    await tenantOwner.designateOwner(ctx, String(v.userId ?? ""), ticked(v.confirmed));
    return { message: "Tenant Owner designated." };
  }, ["/settings/users"]);
}
export async function transferOwnerAction(v: V) {
  return act("tenant.owner.manage", async (ctx) => {
    await tenantOwner.transferOwnership(ctx, String(v.userId ?? ""), ticked(v.confirmed), String(v.reason ?? ""));
    return { message: "Ownership handed over." };
  }, ["/settings/users"]);
}
export async function revokeOwnerAction(reason?: string) {
  return act("tenant.owner.manage", async (ctx) => {
    await tenantOwner.revokeOwnership(ctx, reason ?? "");
    return { message: "Ownership ended. The company has no Tenant Owner until one is designated." };
  }, ["/settings/users"]);
}
export async function updateOrganizationAction(v: V) {
  return act(
    "settings.manage",
    async (ctx) => {
      const currency = String(v.currency ?? "NGN");
      if (!CURRENCY_CODES.includes(currency as CurrencyCode))
        throw new BusinessError(`Unsupported currency code: ${currency}`);
      const old = await db.organization.findUniqueOrThrow({ where: { id: ctx.orgId } });
      const o = await db.organization.update({
        where: { id: ctx.orgId },
        data: {
          name: String(v.name),
          address: (v.address as string) ?? null,
          phone: (v.phone as string) ?? null,
          email: (v.email as string) ?? null,
          currency,
        },
      });
      await logAudit(ctx, {
        action: "ORGANIZATION_UPDATE",
        entity: "Organization",
        entityId: o.id,
        oldValue: old,
        newValue: o,
      });
    },
    ["/settings/organization"],
  );
}
